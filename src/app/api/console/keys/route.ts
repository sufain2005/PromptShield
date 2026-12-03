import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { encryptSecret, generateApiKey } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { apiErrorResponse } from "@/lib/http";
import { requireConsolePermission } from "@/lib/session";

const KEY_ACTION_SCHEMA = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("CREATE_API_KEY"),
    environmentId: z.string().min(1),
    name: z.string().trim().min(2).max(80),
    expiresInDays: z.number().int().min(1).max(365).optional().default(90),
  }),
  z.strictObject({
    action: z.literal("ROTATE_API_KEY"),
    apiKeyId: z.string().min(1),
  }),
  z.strictObject({
    action: z.literal("REVOKE_API_KEY"),
    apiKeyId: z.string().min(1),
  }),
  z.strictObject({
    action: z.literal("ADD_PROVIDER_CREDENTIAL"),
    providerKey: z.literal("google-gemini"),
    label: z.string().trim().min(2).max(80),
    secretValue: z.string().trim().min(10).max(500),
  }),
  z.strictObject({
    action: z.literal("REVOKE_PROVIDER_CREDENTIAL"),
    credentialId: z.string().min(1),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = KEY_ACTION_SCHEMA.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } }, { status: 400 });
    }

    const data = parsed.data;

    if (data.action === "CREATE_API_KEY") {
      const env = await prisma.environment.findUnique({ where: { id: data.environmentId } });
      if (!env) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Environment not found." } }, { status: 404 });

      const ctx = await requireConsolePermission({
        permission: "key:manage",
        organizationId: env.organizationId,
        applicationId: env.applicationId,
        environmentId: env.id,
      });

      const envTag = env.type === "PRODUCTION" ? "live" : env.type === "STAGING" ? "stg" : "dev";
      const gen = generateApiKey(envTag);
      const expiresAt = new Date(Date.now() + data.expiresInDays * 86400 * 1000);

      const created = await prisma.apiKey.create({
        data: {
          organizationId: env.organizationId,
          applicationId: env.applicationId,
          environmentId: env.id,
          name: data.name,
          keyPrefix: gen.keyPrefix,
          keyHash: gen.keyHash,
          expiresAt,
          createdById: ctx.user.id,
        },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: ctx.activeOrgId,
          actorUserId: ctx.user.id,
          action: "API_KEY_CREATED",
          resourceType: "ApiKey",
          resourceId: created.id,
          environmentId: env.id,
          detailsJson: { keyPrefix: created.keyPrefix, expiresAt: expiresAt.toISOString() },
        },
      });

      return NextResponse.json({ apiKey: { id: created.id, keyPrefix: created.keyPrefix }, rawKeyOnce: gen.rawKey }, { status: 201 });
    }

    if (data.action === "ROTATE_API_KEY") {
      const oldKey = await prisma.apiKey.findUnique({ where: { id: data.apiKeyId }, include: { environment: true } });
      if (!oldKey) return NextResponse.json({ error: { code: "NOT_FOUND", message: "API key not found." } }, { status: 404 });

      const ctx = await requireConsolePermission({
        permission: "key:manage",
        organizationId: oldKey.organizationId,
        applicationId: oldKey.applicationId,
        environmentId: oldKey.environmentId,
      });

      const envTag = oldKey.environment.type === "PRODUCTION" ? "live" : oldKey.environment.type === "STAGING" ? "stg" : "dev";
      const gen = generateApiKey(envTag);

      const [rotated] = await prisma.$transaction([
        prisma.apiKey.create({
          data: {
            organizationId: oldKey.organizationId,
            applicationId: oldKey.applicationId,
            environmentId: oldKey.environmentId,
            name: `${oldKey.name} (Rotated)`,
            keyPrefix: gen.keyPrefix,
            keyHash: gen.keyHash,
            scopes: oldKey.scopes,
            rotatedFromId: oldKey.id,
            createdById: ctx.user.id,
          },
        }),
        prisma.apiKey.update({
          where: { id: oldKey.id },
          data: { status: "REVOKED", revokedAt: new Date() },
        }),
      ]);

      await prisma.auditLog.create({
        data: {
          organizationId: ctx.activeOrgId,
          actorUserId: ctx.user.id,
          action: "API_KEY_ROTATED",
          resourceType: "ApiKey",
          resourceId: rotated.id,
          environmentId: oldKey.environmentId,
          detailsJson: { previousKeyId: oldKey.id, newPrefix: rotated.keyPrefix },
        },
      });

      return NextResponse.json({ apiKey: { id: rotated.id, keyPrefix: rotated.keyPrefix }, rawKeyOnce: gen.rawKey });
    }

    if (data.action === "REVOKE_API_KEY") {
      const key = await prisma.apiKey.findUnique({ where: { id: data.apiKeyId } });
      if (!key) return NextResponse.json({ error: { code: "NOT_FOUND", message: "API key not found." } }, { status: 404 });

      const ctx = await requireConsolePermission({
        permission: "key:manage",
        organizationId: key.organizationId,
        applicationId: key.applicationId,
        environmentId: key.environmentId,
      });

      await prisma.apiKey.update({
        where: { id: key.id },
        data: { status: "REVOKED", revokedAt: new Date() },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: ctx.activeOrgId,
          actorUserId: ctx.user.id,
          action: "API_KEY_REVOKED",
          resourceType: "ApiKey",
          resourceId: key.id,
          environmentId: key.environmentId,
          detailsJson: { keyPrefix: key.keyPrefix },
        },
      });

      return NextResponse.json({ revoked: true });
    }

    if (data.action === "ADD_PROVIDER_CREDENTIAL") {
      const ctx = await requireConsolePermission({ permission: "credential:manage" });
      const encryptedSecret = encryptSecret(data.secretValue, 1);

      const created = await prisma.providerCredential.create({
        data: {
          organizationId: ctx.activeOrgId,
          providerKey: data.providerKey,
          label: data.label,
          encryptedSecret,
          keyVersion: 1,
        },
      });

      await prisma.auditLog.create({
        data: {
          organizationId: ctx.activeOrgId,
          actorUserId: ctx.user.id,
          action: "PROVIDER_CREDENTIAL_STORED",
          resourceType: "ProviderCredential",
          resourceId: created.id,
          detailsJson: { providerKey: created.providerKey, label: created.label },
        },
      });

      return NextResponse.json({ credential: { id: created.id, label: created.label, status: created.status } }, { status: 201 });
    }

    // REVOKE_PROVIDER_CREDENTIAL
    const cred = await prisma.providerCredential.findUnique({ where: { id: data.credentialId } });
    if (!cred) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Credential not found." } }, { status: 404 });

    const ctx = await requireConsolePermission({
      permission: "credential:manage",
      organizationId: cred.organizationId,
    });

    await prisma.providerCredential.update({
      where: { id: cred.id },
      data: { status: "REVOKED" },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "PROVIDER_CREDENTIAL_REVOKED",
        resourceType: "ProviderCredential",
        resourceId: cred.id,
      },
    });

    return NextResponse.json({ revoked: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
