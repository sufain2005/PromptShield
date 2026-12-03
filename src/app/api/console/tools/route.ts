import type { OrgRole } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiErrorResponse } from "@/lib/http";
import { requireConsolePermission } from "@/lib/session";
import { approveAndExecuteToolApproval } from "@/lib/tools/broker";

const TOOL_DECISION_SCHEMA = z.strictObject({
  approvalId: z.string().min(1),
  action: z.enum(["APPROVE_AND_EXECUTE", "REJECT"]),
  expectedParametersHash: z.string().optional(),
  rejectionReason: z.string().trim().max(300).optional(),
});

const TOGGLE_TOOL_SCHEMA = z.strictObject({
  toolDefinitionId: z.string().min(1),
  enabled: z.boolean(),
});

export async function GET(req: NextRequest) {
  try {
    const orgId = req.nextUrl.searchParams.get("orgId");
    const ctx = await requireConsolePermission({ permission: "org:read", organizationId: orgId });

    const [definitions, approvals, executions, tickets] = await Promise.all([
      prisma.toolDefinition.findMany({
        where: { organizationId: ctx.activeOrgId },
        orderBy: { name: "asc" },
      }),
      prisma.toolApproval.findMany({
        where: { organizationId: ctx.activeOrgId },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.toolExecution.findMany({
        where: { organizationId: ctx.activeOrgId },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.supportTicket.findMany({
        where: { organizationId: ctx.activeOrgId },
        orderBy: { updatedAt: "desc" },
      }),
    ]);

    return NextResponse.json({ definitions, approvals, executions, tickets });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = TOOL_DECISION_SCHEMA.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } }, { status: 400 });
    }

    const existing = await prisma.toolApproval.findUnique({ where: { id: parsed.data.approvalId } });
    if (!existing) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Approval not found." } }, { status: 404 });
    }

    const ctx = await requireConsolePermission({
      permission: "tool:approve",
      organizationId: existing.organizationId,
      applicationId: existing.applicationId,
      environmentId: existing.environmentId,
    });

    if (parsed.data.action === "REJECT") {
      const updated = await prisma.toolApproval.update({
        where: { id: existing.id },
        data: {
          status: "REJECTED",
          rejectedByUserId: ctx.user.id,
          rejectedAt: new Date(),
          rejectionReason: parsed.data.rejectionReason ?? "Rejected by security reviewer.",
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: ctx.activeOrgId,
          actorUserId: ctx.user.id,
          action: "TOOL_APPROVAL_REJECTED",
          resourceType: "ToolApproval",
          resourceId: existing.id,
          environmentId: existing.environmentId,
        },
      });
      return NextResponse.json({ approval: updated });
    }

    const execResult = await approveAndExecuteToolApproval({
      approvalId: existing.id,
      actorUserId: ctx.user.id,
      actorOrgId: ctx.activeOrgId,
      actorRole: ctx.activeMembership.role as OrgRole,
      expectedParametersHash: parsed.data.expectedParametersHash,
    });

    return NextResponse.json(execResult, { status: execResult.status === "EXECUTED" ? 200 : 400 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = TOGGLE_TOOL_SCHEMA.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } }, { status: 400 });
    }

    const def = await prisma.toolDefinition.findUnique({ where: { id: parsed.data.toolDefinitionId } });
    if (!def) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Tool definition not found." } }, { status: 404 });

    const ctx = await requireConsolePermission({
      permission: "tool:killswitch",
      organizationId: def.organizationId,
    });

    const updated = await prisma.toolDefinition.update({
      where: { id: def.id },
      data: { enabled: parsed.data.enabled },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "TOOL_DEFINITION_TOGGLED",
        resourceType: "ToolDefinition",
        resourceId: def.id,
        detailsJson: { name: def.name, enabled: updated.enabled },
      },
    });

    return NextResponse.json({ definition: updated });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
