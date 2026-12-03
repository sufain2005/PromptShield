import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiErrorResponse } from "@/lib/http";
import { exportSecurityEventsToSentinel, isSentinelExportConfigured } from "@/lib/operations/sentinel";
import { requireConsolePermission } from "@/lib/session";

const AUDIT_ACTION_SCHEMA = z.strictObject({
  action: z.enum(["EXPORT_SENTINEL", "EXPORT_JSON_SNAPSHOT"]),
});

export async function GET(req: NextRequest) {
  try {
    const orgId = req.nextUrl.searchParams.get("orgId");
    const ctx = await requireConsolePermission({ permission: "audit:read", organizationId: orgId });

    const [logs, jobs] = await Promise.all([
      prisma.auditLog.findMany({
        where: { organizationId: ctx.activeOrgId },
        include: { actor: { select: { email: true, name: true } } },
        orderBy: { createdAt: "desc" },
        take: 80,
      }),
      prisma.job.findMany({
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
    ]);

    return NextResponse.json({
      logs,
      jobs,
      sentinelConfigured: isSentinelExportConfigured(),
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = AUDIT_ACTION_SCHEMA.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } }, { status: 400 });
    }

    if (parsed.data.action === "EXPORT_SENTINEL") {
      const ctx = await requireConsolePermission({ permission: "audit:read" });
      const res = await exportSecurityEventsToSentinel({
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
      });
      return NextResponse.json(res);
    }

    const ctx = await requireConsolePermission({ permission: "data:export_delete" });
    const [applications, policies, auditLogs] = await Promise.all([
      prisma.application.findMany({ where: { organizationId: ctx.activeOrgId } }),
      prisma.policyVersion.findMany({ where: { organizationId: ctx.activeOrgId } }),
      prisma.auditLog.findMany({ where: { organizationId: ctx.activeOrgId }, take: 500 }),
    ]);

    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "ORG_METADATA_EXPORTED",
        resourceType: "Organization",
        resourceId: ctx.activeOrgId,
      },
    });

    return NextResponse.json({
      exportedAt: new Date().toISOString(),
      organizationId: ctx.activeOrgId,
      metadataOnly: true,
      applications,
      policies,
      auditLogs,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
