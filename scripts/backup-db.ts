import fs from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const outDir = path.resolve(process.cwd(), "backups");
  await fs.mkdir(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outFile = path.join(outDir, `promptshield-backup-${stamp}.json`);

  const snapshot = {
    exportedAt: new Date().toISOString(),
    schemaVersion: "1.0",
    organizations: await prisma.organization.findMany(),
    applications: await prisma.application.findMany(),
    environments: await prisma.environment.findMany(),
    policies: await prisma.policyVersion.findMany(),
    knowledgeSources: await prisma.knowledgeSource.findMany(),
    knowledgeChunks: await prisma.knowledgeChunk.findMany(),
    supportTickets: await prisma.supportTicket.findMany(),
    toolDefinitions: await prisma.toolDefinition.findMany(),
    evaluationDatasets: await prisma.evaluationDataset.findMany(),
    evaluationCases: await prisma.evaluationCase.findMany(),
    auditLogs: await prisma.auditLog.findMany({ take: 1000, orderBy: { createdAt: "desc" } }),
  };

  await fs.writeFile(outFile, JSON.stringify(snapshot, null, 2), "utf8");
  console.log(`[Backup] Wrote PromptShield snapshot to ${outFile}`);
}

main()
  .catch((err) => {
    console.error("[Backup] Failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
