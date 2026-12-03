import type { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiErrorResponse } from "@/lib/http";
import { DEFAULT_POLICY_CONFIG } from "@/lib/security/guardrails";
import { requireConsolePermission } from "@/lib/session";

const CREATE_POLICY_SCHEMA = z.strictObject({
  name: z.string().trim().min(3).max(100),
  description: z.string().trim().max(400).optional(),
  environmentType: z.enum(["DEVELOPMENT", "STAGING", "PRODUCTION"]),
  applicationId: z.string().optional(),
  blockThreshold: z.number().int().min(10).max(100).default(65),
  reviewThreshold: z.number().int().min(5).max(90).default(30),
  blockOnIndirectInjection: z.boolean().default(true),
  redactSensitiveOutput: z.boolean().default(true),
  requireToolApprovalForWrites: z.boolean().default(true),
  rulesetVersion: z.string().trim().min(3).max(40).default("rules-v1.1.0"),
});

const TRANSITION_SCHEMA = z.strictObject({
  policyId: z.string().min(1),
  action: z.enum(["MARK_APPROVED", "ACTIVATE", "ROLLBACK"]),
  environmentId: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const orgId = req.nextUrl.searchParams.get("orgId");
    const ctx = await requireConsolePermission({ permission: "org:read", organizationId: orgId });

    const [policies, environments] = await Promise.all([
      prisma.policyVersion.findMany({
        where: { organizationId: ctx.activeOrgId },
        orderBy: [{ environmentType: "asc" }, { versionNumber: "desc" }],
      }),
      prisma.environment.findMany({
        where: { organizationId: ctx.activeOrgId },
        select: { id: true, name: true, type: true, activePolicyVersionId: true, writeToolsDisabled: true },
      }),
    ]);

    return NextResponse.json({ policies, environments });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = CREATE_POLICY_SCHEMA.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } }, { status: 400 });
    }

    const ctx = await requireConsolePermission({ permission: "policy:draft" });
    const latest = await prisma.policyVersion.findFirst({
      where: { organizationId: ctx.activeOrgId, environmentType: parsed.data.environmentType },
      orderBy: { versionNumber: "desc" },
    });

    const config = {
      ...DEFAULT_POLICY_CONFIG,
      rulesetVersion: parsed.data.rulesetVersion,
      blockThreshold: parsed.data.blockThreshold,
      reviewThreshold: parsed.data.reviewThreshold,
      blockOnIndirectInjection: parsed.data.blockOnIndirectInjection,
      redactSensitiveOutput: parsed.data.redactSensitiveOutput,
      requireToolApprovalForWrites: parsed.data.requireToolApprovalForWrites,
    };

    const created = await prisma.policyVersion.create({
      data: {
        organizationId: ctx.activeOrgId,
        applicationId: parsed.data.applicationId ?? null,
        environmentType: parsed.data.environmentType,
        versionNumber: (latest?.versionNumber ?? 0) + 1,
        name: parsed.data.name,
        description: parsed.data.description,
        status: "DRAFT",
        rulesetVersion: parsed.data.rulesetVersion,
        configJson: config as unknown as Prisma.InputJsonValue,
        createdByUserId: ctx.user.id,
      },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "POLICY_DRAFT_CREATED",
        resourceType: "PolicyVersion",
        resourceId: created.id,
        detailsJson: { versionNumber: created.versionNumber, environmentType: created.environmentType },
      },
    });

    return NextResponse.json({ policy: created }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = TRANSITION_SCHEMA.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } }, { status: 400 });
    }

    const policy = await prisma.policyVersion.findUnique({ where: { id: parsed.data.policyId } });
    if (!policy) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Policy version not found." } }, { status: 404 });
    }

    const requiredPermission =
      parsed.data.action === "MARK_APPROVED"
        ? "policy:approve"
        : parsed.data.action === "ACTIVATE"
          ? "policy:activate"
          : "policy:rollback";

    const ctx = await requireConsolePermission({
      permission: requiredPermission,
      organizationId: policy.organizationId,
    });

    if (parsed.data.action === "MARK_APPROVED") {
      const updated = await prisma.policyVersion.update({
        where: { id: policy.id },
        data: {
          status: "APPROVED",
          approvedByUserId: ctx.user.id,
          approvedAt: new Date(),
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: ctx.activeOrgId,
          actorUserId: ctx.user.id,
          action: "POLICY_APPROVED",
          resourceType: "PolicyVersion",
          resourceId: policy.id,
          detailsJson: { versionNumber: policy.versionNumber, name: policy.name },
        },
      });
      return NextResponse.json({ policy: updated });
    }

    if (parsed.data.action === "ACTIVATE") {
      if (policy.status !== "APPROVED" && policy.status !== "ROLLED_BACK" && policy.status !== "ACTIVE") {
        return NextResponse.json(
          { error: { code: "POLICY_NOT_APPROVED", message: "Only APPROVED or previously approved policies can be activated." } },
          { status: 400 }
        );
      }

      const targetEnv = parsed.data.environmentId
        ? await prisma.environment.findFirst({
            where: { id: parsed.data.environmentId, organizationId: ctx.activeOrgId },
          })
        : await prisma.environment.findFirst({
            where: { organizationId: ctx.activeOrgId, type: policy.environmentType },
          });

      if (!targetEnv) {
        return NextResponse.json({ error: { code: "ENV_NOT_FOUND", message: "Matching target environment not found." } }, { status: 404 });
      }

      const previousId = targetEnv.activePolicyVersionId;

      await prisma.$transaction(async (tx) => {
        if (previousId && previousId !== policy.id) {
          await tx.policyVersion.update({
            where: { id: previousId },
            data: { status: "APPROVED" },
          });
        }
        await tx.policyVersion.update({
          where: { id: policy.id },
          data: { status: "ACTIVE" },
        });
        await tx.environment.update({
          where: { id: targetEnv.id },
          data: { activePolicyVersionId: policy.id },
        });
      });

      await prisma.auditLog.create({
        data: {
          organizationId: ctx.activeOrgId,
          actorUserId: ctx.user.id,
          action: "POLICY_PROMOTED_ACTIVE",
          resourceType: "PolicyVersion",
          resourceId: policy.id,
          environmentId: targetEnv.id,
          detailsJson: { previousPolicyId: previousId, newPolicyId: policy.id, versionNumber: policy.versionNumber },
        },
      });

      return NextResponse.json({ activated: true, environmentId: targetEnv.id, policyId: policy.id });
    }

    // ROLLBACK: revert environment from current active policy back to target approved policy
    const targetEnv = parsed.data.environmentId
      ? await prisma.environment.findFirst({
          where: { id: parsed.data.environmentId, organizationId: ctx.activeOrgId },
        })
      : await prisma.environment.findFirst({
          where: { organizationId: ctx.activeOrgId, type: policy.environmentType },
        });

    if (!targetEnv) {
      return NextResponse.json({ error: { code: "ENV_NOT_FOUND", message: "Target environment not found." } }, { status: 404 });
    }

    const previousActiveId = targetEnv.activePolicyVersionId;
    await prisma.$transaction(async (tx) => {
      if (previousActiveId && previousActiveId !== policy.id) {
        await tx.policyVersion.update({
          where: { id: previousActiveId },
          data: { status: "ROLLED_BACK" },
        });
      }
      await tx.policyVersion.update({
        where: { id: policy.id },
        data: { status: "ACTIVE" },
      });
      await tx.environment.update({
        where: { id: targetEnv.id },
        data: { activePolicyVersionId: policy.id },
      });
    });

    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "POLICY_ROLLED_BACK",
        resourceType: "PolicyVersion",
        resourceId: policy.id,
        environmentId: targetEnv.id,
        detailsJson: { rolledBackFromId: previousActiveId, restoredPolicyId: policy.id },
      },
    });

    return NextResponse.json({ rolledBack: true, restoredPolicyId: policy.id, environmentId: targetEnv.id });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
