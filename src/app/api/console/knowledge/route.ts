import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiErrorResponse } from "@/lib/http";
import { validateAndChunkKnowledgeText } from "@/lib/security/guardrails";
import { requireConsolePermission } from "@/lib/session";

const INGEST_SCHEMA = z.strictObject({
  environmentId: z.string().min(1),
  title: z.string().trim().min(2).max(120),
  sourceType: z.enum(["plain_text", "markdown"]),
  accessTier: z.enum(["PUBLIC", "CUSTOMER", "INTERNAL", "RESTRICTED"]),
  provenance: z.string().trim().min(2).max(180),
  content: z.string().min(1),
});

export async function GET(req: NextRequest) {
  try {
    const orgId = req.nextUrl.searchParams.get("orgId");
    const ctx = await requireConsolePermission({ permission: "org:read", organizationId: orgId });

    const [sources, environments] = await Promise.all([
      prisma.knowledgeSource.findMany({
        where: { organizationId: ctx.activeOrgId },
        include: {
          environment: { select: { id: true, name: true, type: true } },
          _count: { select: { chunks: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.environment.findMany({
        where: { organizationId: ctx.activeOrgId },
        select: { id: true, name: true, type: true, application: { select: { name: true } } },
      }),
    ]);

    return NextResponse.json({ sources, environments });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = INGEST_SCHEMA.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.message } }, { status: 400 });
    }

    const env = await prisma.environment.findUnique({ where: { id: parsed.data.environmentId } });
    if (!env) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Environment not found." } }, { status: 404 });

    const ctx = await requireConsolePermission({
      permission: "knowledge:write",
      organizationId: env.organizationId,
      applicationId: env.applicationId,
      environmentId: env.id,
    });

    const processed = validateAndChunkKnowledgeText({
      title: parsed.data.title,
      content: parsed.data.content,
      sourceType: parsed.data.sourceType,
      provenance: parsed.data.provenance,
    });

    const source = await prisma.knowledgeSource.create({
      data: {
        organizationId: env.organizationId,
        applicationId: env.applicationId,
        environmentId: env.id,
        title: parsed.data.title,
        sourceType: parsed.data.sourceType,
        accessTier: parsed.data.accessTier,
        provenance: parsed.data.provenance,
        contentHash: processed.contentHash,
        byteSize: processed.byteSize,
        createdById: ctx.user.id,
      },
    });

    await prisma.knowledgeChunk.createMany({
      data: processed.chunks.map((c) => ({
        sourceId: source.id,
        organizationId: env.organizationId,
        applicationId: env.applicationId,
        environmentId: env.id,
        accessTier: parsed.data.accessTier,
        chunkIndex: c.chunkIndex,
        content: c.content,
        contentHash: c.contentHash,
      })),
    });

    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "KNOWLEDGE_SOURCE_INGESTED",
        resourceType: "KnowledgeSource",
        resourceId: source.id,
        environmentId: env.id,
        detailsJson: {
          title: source.title,
          accessTier: source.accessTier,
          byteSize: source.byteSize,
          chunkCount: processed.chunks.length,
        },
      },
    });

    return NextResponse.json({ source, chunkCount: processed.chunks.length }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const sourceId = req.nextUrl.searchParams.get("id");
    if (!sourceId) return NextResponse.json({ error: { code: "MISSING_ID", message: "Missing source id" } }, { status: 400 });

    const src = await prisma.knowledgeSource.findUnique({ where: { id: sourceId } });
    if (!src) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Source not found." } }, { status: 404 });

    const ctx = await requireConsolePermission({
      permission: "knowledge:write",
      organizationId: src.organizationId,
      applicationId: src.applicationId,
      environmentId: src.environmentId,
    });

    await prisma.knowledgeSource.delete({ where: { id: src.id } });
    await prisma.auditLog.create({
      data: {
        organizationId: ctx.activeOrgId,
        actorUserId: ctx.user.id,
        action: "KNOWLEDGE_SOURCE_DELETED",
        resourceType: "KnowledgeSource",
        resourceId: src.id,
      },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
