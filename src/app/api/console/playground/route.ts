import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { decryptSecret, signDelegationToken, verifyDelegationToken } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { executeProtectedGatewayPipeline } from "@/lib/gateway/engine";
import { apiErrorResponse } from "@/lib/http";
import { requireConsolePermission } from "@/lib/session";

const PLAYGROUND_SCHEMA = z.strictObject({
  environmentId: z.string().min(1),
  input: z.string().trim().min(1).max(8000),
  simulatedEndUserId: z.string().trim().min(1).max(60).default("rider-demo-42"),
  simulatedAccessTier: z.enum(["PUBLIC", "CUSTOMER", "INTERNAL", "RESTRICTED"]).default("CUSTOMER"),
  conversationKey: z.string().trim().max(80).optional(),
  simulateProviderFailure: z.enum(["NONE", "PROVIDER_ERROR", "TIMEOUT", "MODEL_REFUSAL"]).default("NONE"),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = PLAYGROUND_SCHEMA.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } }, { status: 400 });
    }

    const env = await prisma.environment.findUnique({
      where: { id: parsed.data.environmentId },
      include: { activePolicy: true },
    });
    if (!env) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Environment not found." } }, { status: 404 });
    }

    const ctx = await requireConsolePermission({
      permission: "playground:use",
      organizationId: env.organizationId,
      applicationId: env.applicationId,
      environmentId: env.id,
    });

    // Demonstrate true signed delegation verification even inside Playground
    const delegationSecret = decryptSecret(env.delegationSecretEnc);
    const token = signDelegationToken(
      {
        sub: parsed.data.simulatedEndUserId,
        orgId: env.organizationId,
        envId: env.id,
        accessTier: parsed.data.simulatedAccessTier,
        roles: [parsed.data.simulatedAccessTier],
      },
      delegationSecret
    );
    const verified = verifyDelegationToken(token, delegationSecret, env.organizationId, env.id);
    if (!verified.valid) {
      return NextResponse.json({ error: { code: verified.error, message: "Delegation check failed." } }, { status: 401 });
    }

    const result = await executeProtectedGatewayPipeline({
      requestId: `pg_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      startedAt: Date.now(),
      env,
      policyVersion: env.activePolicy,
      endUserId: verified.claims.sub,
      endUserRoles: verified.claims.roles,
      accessTier: verified.claims.accessTier,
      input: parsed.data.input,
      conversationKey: parsed.data.conversationKey,
      internalTestHook:
        parsed.data.simulateProviderFailure !== "NONE"
          ? { simulateFailure: parsed.data.simulateProviderFailure }
          : undefined,
    });

    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "PLAYGROUND_REQUEST_EXECUTED",
        resourceType: "GatewayRequest",
        resourceId: result.requestId,
        environmentId: env.id,
        detailsJson: { outcome: result.outcome, providerMode: result.providerMode },
      },
    });

    return NextResponse.json(result);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
