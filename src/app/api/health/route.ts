import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getEnvConfig } from "@/lib/env";
import { isSentinelExportConfigured } from "@/lib/operations/sentinel";
import { listAllCircuits } from "@/lib/security/circuit-breaker";

export async function GET() {
  const env = getEnvConfig();
  let dbConnected = false;
  let pendingJobs = 0;
  let runningJobs = 0;
  let deadLetterJobs = 0;
  let dbError: string | null = null;

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbConnected = true;
    const [p, r, d] = await Promise.all([
      prisma.job.count({ where: { status: "PENDING" } }),
      prisma.job.count({ where: { status: "RUNNING" } }),
      prisma.job.count({ where: { status: "DEAD_LETTER" } }),
    ]);
    pendingJobs = p;
    runningJobs = r;
    deadLetterJobs = d;
  } catch (err) {
    dbError = err instanceof Error ? err.message : "Database unavailable";
  }

  return NextResponse.json({
    status: dbConnected ? "ok" : "degraded",
    timestamp: new Date().toISOString(),
    database: {
      connected: dbConnected,
      error: dbError,
    },
    provider: {
      defaultMode: env.defaultProviderMode === "gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE",
      geminiKeyConfigured: Boolean(env.geminiApiKey),
      circuits: listAllCircuits(),
    },
    workerQueue: {
      pendingJobs,
      runningJobs,
      deadLetterJobs,
    },
    integrations: {
      sentinelDeskConfigured: isSentinelExportConfigured(),
    },
  });
}
