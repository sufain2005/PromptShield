import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { claimNextJob } from "@/worker/eval-worker";

const hasDatabase = Boolean(process.env.DATABASE_URL && !process.env.DATABASE_URL.includes("CHANGE_ME"));

describe.skipIf(!hasDatabase)("Live PostgreSQL Integration & Worker Lease Recovery", () => {
  it("claims pending or expired-lease evaluation jobs atomically via SKIP LOCKED", async () => {
    const expiredLease = new Date(Date.now() - 10_000);
    const job = await prisma.job.create({
      data: {
        type: "EVALUATION_RUN",
        status: "RUNNING",
        lockedBy: "crashed-worker",
        lockedUntil: expiredLease,
        payloadJson: { runId: "non-existent-test-run" },
      },
    });

    try {
      const claimed = await claimNextJob("recovery-worker-test", 60);
      expect(claimed?.id).toBe(job.id);
      expect(claimed?.attempts).toBe(1);
    } finally {
      await prisma.job.delete({ where: { id: job.id } });
    }
  });
});
