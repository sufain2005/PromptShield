import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { apiErrorResponse } from "@/lib/http";
import { requireConsolePermission } from "@/lib/session";

export async function GET(req: NextRequest) {
  try {
    const orgId = req.nextUrl.searchParams.get("orgId");
    const ctx = await requireConsolePermission({ permission: "org:read", organizationId: orgId });

    const requests = await prisma.gatewayRequest.findMany({
      where: { organizationId: ctx.activeOrgId },
      include: {
        application: { select: { name: true } },
        environment: { select: { name: true, type: true, capturePrompts: true, captureResponses: true } },
        policyVersion: { select: { name: true, versionNumber: true, rulesetVersion: true } },
        decisions: { orderBy: { createdAt: "asc" } },
      },
      orderBy: { createdAt: "desc" },
      take: 60,
    });

    return NextResponse.json({ requests });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const requestId = req.nextUrl.searchParams.get("id");
    const ctx = await requireConsolePermission({ permission: "data:export_delete" });

    if (requestId) {
      const target = await prisma.gatewayRequest.findFirst({
        where: { id: requestId, organizationId: ctx.activeOrgId },
      });
      if (!target) {
        return NextResponse.json({ error: { code: "NOT_FOUND", message: "Request not found." } }, { status: 404 });
      }
      await prisma.gatewayRequest.delete({ where: { id: target.id } });
    } else {
      // Purge expired logs per retention policy
      await prisma.gatewayRequest.deleteMany({
        where: { organizationId: ctx.activeOrgId, expiresAt: { lt: new Date() } },
      });
    }

    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "REQUEST_DATA_PURGED",
        resourceType: "GatewayRequest",
        resourceId: requestId ?? "expired-retention-sweep",
      },
    });

    return NextResponse.json({ purged: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
