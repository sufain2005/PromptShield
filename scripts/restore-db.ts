import fs from "node:fs/promises";
import path from "node:path";
import { PrismaClient, type Prisma } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const target = process.argv[2];
  if (!target) {
    console.error("Usage: npm run db:restore -- <path-to-backup.json>");
    process.exit(1);
  }

  const absPath = path.resolve(process.cwd(), target);
  const raw = await fs.readFile(absPath, "utf8");
  const snapshot = JSON.parse(raw) as {
    organizations?: Array<{ id: string; name: string; slug: string }>;
    policies?: Array<{
      id: string;
      organizationId: string;
      applicationId: string | null;
      environmentType: "DEVELOPMENT" | "STAGING" | "PRODUCTION";
      versionNumber: number;
      name: string;
      description: string | null;
      status: "DRAFT" | "TESTED" | "APPROVED" | "ACTIVE" | "ROLLED_BACK" | "ARCHIVED";
      rulesetVersion: string;
      configJson: Prisma.InputJsonValue;
    }>;
  };

  let restoredOrgs = 0;
  for (const org of snapshot.organizations ?? []) {
    await prisma.organization.upsert({
      where: { id: org.id },
      update: { name: org.name },
      create: { id: org.id, name: org.name, slug: org.slug },
    });
    restoredOrgs += 1;
  }

  let restoredPolicies = 0;
  for (const pol of snapshot.policies ?? []) {
    await prisma.policyVersion.upsert({
      where: { id: pol.id },
      update: { status: pol.status, configJson: pol.configJson },
      create: {
        id: pol.id,
        organizationId: pol.organizationId,
        applicationId: pol.applicationId,
        environmentType: pol.environmentType,
        versionNumber: pol.versionNumber,
        name: pol.name,
        description: pol.description,
        status: pol.status,
        rulesetVersion: pol.rulesetVersion,
        configJson: pol.configJson,
      },
    });
    restoredPolicies += 1;
  }

  console.log(`[Restore] Restored ${restoredOrgs} organisations and ${restoredPolicies} policy versions.`);
}

main()
  .catch((err) => {
    console.error("[Restore] Failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
