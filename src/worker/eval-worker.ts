import { prisma } from "../lib/db";
import { getEnvConfig } from "../lib/env";
import { runEvaluationJob } from "../lib/evaluations/runner";

interface ClaimedJobRow {
  id: string;
  type: string;
  payloadJson: { runId?: string };
  attempts: number;
  maxAttempts: number;
}

export async function claimNextJob(workerId: string, leaseSeconds: number): Promise<ClaimedJobRow | null> {
  const leaseUntil = new Date(Date.now() + leaseSeconds * 1000);
  const now = new Date();

  const rows = await prisma.$queryRaw<ClaimedJobRow[]>`
    WITH candidate AS (
      SELECT id
      FROM "Job"
      WHERE (
        (status = 'PENDING' AND "runAfter" <= ${now})
        OR (status = 'RUNNING' AND "lockedUntil" IS NOT NULL AND "lockedUntil" < ${now})
      )
      AND attempts < "maxAttempts"
      ORDER BY "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE "Job" j
    SET
      status = 'RUNNING',
      attempts = j.attempts + 1,
      "lockedBy" = ${workerId},
      "lockedUntil" = ${leaseUntil},
      "updatedAt" = ${now}
    FROM candidate
    WHERE j.id = candidate.id
    RETURNING j.id, j.type, j."payloadJson", j.attempts, j."maxAttempts";
  `;

  return rows[0] ?? null;
}

export async function processSingleJob(workerId: string, leaseSeconds: number): Promise<boolean> {
  const job = await claimNextJob(workerId, leaseSeconds);
  if (!job) return false;

  const heartbeat = setInterval(async () => {
    try {
      await prisma.job.update({
        where: { id: job.id },
        data: { lockedUntil: new Date(Date.now() + leaseSeconds * 1000) },
      });
    } catch {
      // Ignore transient heartbeat errors
    }
  }, Math.max(5000, Math.floor((leaseSeconds * 1000) / 3)));

  try {
    if (job.type === "EVALUATION_RUN" && job.payloadJson?.runId) {
      await runEvaluationJob(job.payloadJson.runId);
    } else {
      throw new Error(`Unsupported job type or missing runId: ${job.type}`);
    }

    await prisma.job.update({
      where: { id: job.id },
      data: {
        status: "COMPLETED",
        lockedBy: null,
        lockedUntil: null,
        completedAt: new Date(),
        lastError: null,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown worker error";
    const exhausted = job.attempts >= job.maxAttempts;
    const backoffSeconds = Math.min(300, Math.pow(2, job.attempts) * 5);

    await prisma.job.update({
      where: { id: job.id },
      data: {
        status: exhausted ? "DEAD_LETTER" : "PENDING",
        lockedBy: null,
        lockedUntil: null,
        runAfter: new Date(Date.now() + backoffSeconds * 1000),
        lastError: message,
      },
    });

    if (job.payloadJson?.runId && exhausted) {
      await prisma.evaluationRun.updateMany({
        where: { id: job.payloadJson.runId },
        data: {
          status: "FAILED",
          completedAt: new Date(),
          errorMessage: `Worker exhausted retries: ${message}`,
        },
      });
    }
  } finally {
    clearInterval(heartbeat);
  }

  return true;
}

async function main() {
  const env = getEnvConfig();
  const once = process.argv.includes("--once");
  let stopping = false;

  process.on("SIGINT", () => {
    stopping = true;
  });
  process.on("SIGTERM", () => {
    stopping = true;
  });

  console.log(`[PromptShield Eval Worker] Starting (${env.workerId}), once=${once}`);

  while (!stopping) {
    try {
      const didWork = await processSingleJob(env.workerId, env.workerLeaseSeconds);
      if (once) {
        if (!didWork) {
          console.log("[PromptShield Eval Worker] No queued jobs found (--once exiting).");
        }
        break;
      }
      if (!didWork) {
        await new Promise((r) => setTimeout(r, env.workerPollIntervalMs));
      }
    } catch (err) {
      console.error("[PromptShield Eval Worker] Loop error:", err);
      if (once) break;
      await new Promise((r) => setTimeout(r, env.workerPollIntervalMs));
    }
  }

  await prisma.$disconnect();
}

// Only auto-start when executed directly as a CLI worker script
if (process.argv[1]?.includes("eval-worker")) {
  main();
}
