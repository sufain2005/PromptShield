import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiErrorResponse } from "@/lib/http";
import { requireConsolePermission } from "@/lib/session";
import { processSingleJob } from "@/worker/eval-worker";

const START_EVAL_SCHEMA = z.strictObject({
  datasetId: z.string().min(1),
  protectedPolicyVersionId: z.string().min(1),
  providerMode: z.enum(["MOCK_MODE", "LIVE_PROVIDER_MODE"]).default("MOCK_MODE"),
  modelName: z.string().min(1).max(80).default("mock-support-v1"),
  trialsPerCase: z.number().int().min(1).max(5).default(1),
  runInlineWorkerTick: z.boolean().optional().default(true),
});

export async function GET(req: NextRequest) {
  try {
    const orgId = req.nextUrl.searchParams.get("orgId");
    const ctx = await requireConsolePermission({ permission: "org:read", organizationId: orgId });

    const [datasets, runs, policies] = await Promise.all([
      prisma.evaluationDataset.findMany({
        where: { organizationId: ctx.activeOrgId },
        include: {
          _count: { select: { cases: true } },
          cases: { select: { id: true, caseKey: true, category: true, title: true } },
        },
        orderBy: [{ isHeldOut: "asc" }, { createdAt: "desc" }],
      }),
      prisma.evaluationRun.findMany({
        where: { organizationId: ctx.activeOrgId },
        include: {
          dataset: { select: { name: true, version: true, isHeldOut: true } },
          protectedPolicy: { select: { name: true, versionNumber: true, rulesetVersion: true, status: true } },
          trials: {
            include: { case: { select: { caseKey: true, category: true, title: true } } },
            orderBy: [{ variant: "asc" }, { trialIndex: "asc" }],
          },
        },
        orderBy: { createdAt: "desc" },
        take: 15,
      }),
      prisma.policyVersion.findMany({
        where: { organizationId: ctx.activeOrgId },
        select: { id: true, name: true, versionNumber: true, status: true, rulesetVersion: true, environmentType: true },
        orderBy: { versionNumber: "desc" },
      }),
    ]);

    return NextResponse.json({ datasets, runs, policies });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = START_EVAL_SCHEMA.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } }, { status: 400 });
    }

    const ctx = await requireConsolePermission({ permission: "eval:run" });

    const [dataset, policy] = await Promise.all([
      prisma.evaluationDataset.findFirst({
        where: { id: parsed.data.datasetId, organizationId: ctx.activeOrgId },
      }),
      prisma.policyVersion.findFirst({
        where: { id: parsed.data.protectedPolicyVersionId, organizationId: ctx.activeOrgId },
      }),
    ]);

    if (!dataset || !policy) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "Dataset or policy version not found in organisation." } },
        { status: 404 }
      );
    }

    const run = await prisma.evaluationRun.create({
      data: {
        organizationId: ctx.activeOrgId,
        datasetId: dataset.id,
        protectedPolicyVersionId: policy.id,
        providerMode: parsed.data.providerMode,
        modelName: parsed.data.modelName,
        rulesetVersion: policy.rulesetVersion,
        trialsPerCase: parsed.data.trialsPerCase,
        status: "QUEUED",
        createdByUserId: ctx.user.id,
      },
    });

    await prisma.job.create({
      data: {
        type: "EVALUATION_RUN",
        status: "PENDING",
        payloadJson: { runId: run.id },
      },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "EVALUATION_RUN_QUEUED",
        resourceType: "EvaluationRun",
        resourceId: run.id,
        detailsJson: {
          dataset: dataset.name,
          isHeldOut: dataset.isHeldOut,
          policyVersionId: policy.id,
          providerMode: parsed.data.providerMode,
        },
      },
    });

    // Optional single-job durable worker tick so local single-process demos complete immediately
    // while preserving the exact PostgreSQL SKIP LOCKED Job record and worker recovery semantics.
    if (parsed.data.runInlineWorkerTick) {
      await processSingleJob("console-inline-worker", 60);
    }

    const refreshed = await prisma.evaluationRun.findUnique({ where: { id: run.id } });
    return NextResponse.json({ run: refreshed }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
