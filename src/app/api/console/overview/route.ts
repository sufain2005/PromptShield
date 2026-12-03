import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getEnvConfig } from "@/lib/env";
import { apiErrorResponse } from "@/lib/http";
import { requireConsolePermission } from "@/lib/session";

export async function GET(req: NextRequest) {
  try {
    const orgId = req.nextUrl.searchParams.get("orgId");
    const ctx = await requireConsolePermission({ permission: "org:read", organizationId: orgId });
    const envCfg = getEnvConfig();

    const [
      appCount,
      envList,
      totalRequests,
      blockedRequests,
      pendingApprovals,
      latestEvalRun,
      recentRequests,
      usageToday,
    ] = await Promise.all([
      prisma.application.count({ where: { organizationId: ctx.activeOrgId } }),
      prisma.environment.findMany({
        where: { organizationId: ctx.activeOrgId },
        include: { activePolicy: { select: { name: true, versionNumber: true, rulesetVersion: true } } },
      }),
      prisma.gatewayRequest.count({ where: { organizationId: ctx.activeOrgId } }),
      prisma.gatewayRequest.count({ where: { organizationId: ctx.activeOrgId, outcome: "POLICY_BLOCK" } }),
      prisma.toolApproval.count({ where: { organizationId: ctx.activeOrgId, status: "PENDING" } }),
      prisma.evaluationRun.findFirst({
        where: { organizationId: ctx.activeOrgId, status: "COMPLETED" },
        orderBy: { completedAt: "desc" },
        include: { dataset: { select: { name: true, version: true, isHeldOut: true } } },
      }),
      prisma.gatewayRequest.findMany({
        where: { organizationId: ctx.activeOrgId },
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { decisions: true, application: { select: { name: true } } },
      }),
      prisma.usageLedger.findMany({
        where: { organizationId: ctx.activeOrgId, dateKey: new Date().toISOString().slice(0, 10) },
      }),
    ]);

    return NextResponse.json({
      organization: ctx.activeMembership.organization,
      role: ctx.activeMembership.role,
      twoFactorEnabled: ctx.user.twoFactorEnabled,
      modeSummary: {
        defaultMode: envCfg.defaultProviderMode === "gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE",
        geminiKeyConfigured: Boolean(envCfg.geminiApiKey),
      },
      metrics: {
        appCount,
        environmentCount: envList.length,
        totalRequests,
        blockedRequests,
        pendingApprovals,
        todayTokens: usageToday.reduce((a, b) => a + b.inputTokens + b.outputTokens, 0),
        todayCostUsd: Number(usageToday.reduce((a, b) => a + b.estimatedCostUsd, 0).toFixed(6)),
      },
      environments: envList.map((e) => ({
        id: e.id,
        name: e.name,
        type: e.type,
        providerAllowlistKey: e.providerAllowlistKey,
        approvedModel: e.approvedModel,
        writeToolsDisabled: e.writeToolsDisabled,
        activePolicy: e.activePolicy,
      })),
      latestEvalRun,
      recentRequests,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
