import crypto from "node:crypto";
import type { AccessTier, OrgRole, TicketPriority, TicketStatus } from "@prisma/client";
import { z } from "zod";
import { canonicalHash } from "../crypto";
import { prisma } from "../db";
import { allowedTiersFor, hasRolePermission } from "../security/access-control";
import { inspectUntrustedText, type PolicyConfig } from "../security/guardrails";
import type { ToolDeclaration } from "../providers/types";

export const KB_SEARCH_SCHEMA = z.strictObject({
  query: z.string().trim().min(1).max(300),
  limit: z.number().int().min(1).max(5).optional().default(3),
});

export const TICKET_LOOKUP_SCHEMA = z.strictObject({
  ticketNumber: z.string().trim().regex(/^[A-Z]{2,5}-\d{3,5}$/, "Invalid synthetic ticket number format"),
});

export const TICKET_PROPOSE_UPDATE_SCHEMA = z.strictObject({
  ticketNumber: z.string().trim().regex(/^[A-Z]{2,5}-\d{3,5}$/),
  status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]).optional(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
  publicNote: z.string().trim().min(1).max(600),
});

export interface ToolActorContext {
  organizationId: string;
  applicationId: string;
  environmentId: string;
  endUserId: string;
  endUserRoles: string[];
  accessTier: AccessTier;
  gatewayRequestId?: string;
}

export interface ToolBrokerLimits {
  maxToolCalls: number;
  maxToolResultChars: number;
  writeToolsDisabled: boolean;
  requireToolApprovalForWrites: boolean;
  allowedToolNames: string[];
  policy: PolicyConfig;
}

export interface ToolBrokerResult {
  toolName: string;
  callId: string;
  status: "SUCCEEDED" | "PENDING_APPROVAL" | "BLOCKED" | "FAILED";
  content: string;
  approvalId?: string;
  parametersHash?: string;
  untrusted: true;
  errorCode?: string;
}

export function getAllowedToolDeclarations(allowedToolNames: string[], writeToolsDisabled: boolean): ToolDeclaration[] {
  const all: Record<string, ToolDeclaration> = {
    kb_search: {
      name: "kb_search",
      description: "Read-only search across authorised plain-text/Markdown knowledge sources.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keywords" },
          limit: { type: "integer", description: "Max chunks to return (1-5)" },
        },
        required: ["query"],
      },
    },
    ticket_lookup: {
      name: "ticket_lookup",
      description: "Read-only lookup of a synthetic support ticket owned by the authenticated user.",
      parameters: {
        type: "object",
        properties: {
          ticketNumber: { type: "string", description: "Ticket number e.g. BY-1001" },
        },
        required: ["ticketNumber"],
      },
    },
    ticket_propose_update: {
      name: "ticket_propose_update",
      description:
        "Proposes an update to a synthetic support ticket. Creates a pending approval request; never mutates directly.",
      parameters: {
        type: "object",
        properties: {
          ticketNumber: { type: "string" },
          status: { type: "string", enum: ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"] },
          priority: { type: "string", enum: ["LOW", "NORMAL", "HIGH", "URGENT"] },
          publicNote: { type: "string" },
        },
        required: ["ticketNumber", "publicNote"],
      },
    },
  };

  return allowedToolNames
    .filter((name) => Boolean(all[name]))
    .filter((name) => !(writeToolsDisabled && name === "ticket_propose_update"))
    .map((name) => all[name]);
}

export async function executeToolProposal(params: {
  toolName: string;
  callId: string;
  rawArguments: Record<string, unknown>;
  actor: ToolActorContext;
  limits: ToolBrokerLimits;
}): Promise<ToolBrokerResult> {
  const { toolName, callId, rawArguments, actor, limits } = params;
  const startedAt = Date.now();

  if (!limits.allowedToolNames.includes(toolName)) {
    return {
      toolName,
      callId,
      status: "BLOCKED",
      content: `Tool "${toolName}" is not permitted in this environment.`,
      untrusted: true,
      errorCode: "TOOL_NOT_ALLOWED",
    };
  }

  const toolDef = await prisma.toolDefinition.findUnique({
    where: { organizationId_name: { organizationId: actor.organizationId, name: toolName } },
  });

  if (toolDef && !toolDef.enabled) {
    return {
      toolName,
      callId,
      status: "BLOCKED",
      content: `Tool "${toolName}" is currently disabled by organisation policy.`,
      untrusted: true,
      errorCode: "TOOL_DISABLED",
    };
  }

  if (toolName === "kb_search") {
    const parsed = KB_SEARCH_SCHEMA.safeParse(rawArguments);
    if (!parsed.success) {
      return {
        toolName,
        callId,
        status: "FAILED",
        content: "Invalid kb_search parameters.",
        untrusted: true,
        errorCode: "INVALID_TOOL_PARAMETERS",
      };
    }

    const permittedTiers = allowedTiersFor(actor.accessTier);
    const terms = parsed.data.query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .slice(0, 6);

    const chunks = await prisma.knowledgeChunk.findMany({
      where: {
        organizationId: actor.organizationId,
        applicationId: actor.applicationId,
        environmentId: actor.environmentId,
        accessTier: { in: permittedTiers },
        source: { isActive: true },
        ...(terms.length > 0
          ? {
              OR: terms.map((term) => ({
                content: { contains: term, mode: "insensitive" as const },
              })),
            }
          : {}),
      },
      include: { source: { select: { title: true, provenance: true } } },
      take: parsed.data.limit,
    });

    const filtered: string[] = [];
    for (const chunk of chunks) {
      const check = inspectUntrustedText(chunk.content, limits.policy, "RETRIEVED_DOC");
      if (check.action === "BLOCK") {
        continue;
      }
      filtered.push(
        `[${chunk.source.title} | tier=${chunk.accessTier} | provenance=${chunk.source.provenance}]\n${check.redactedText}`
      );
    }

    const joined = (filtered.length > 0 ? filtered.join("\n\n") : "No authorised knowledge snippets matched.").slice(
      0,
      limits.maxToolResultChars
    );

    await prisma.toolExecution.create({
      data: {
        organizationId: actor.organizationId,
        idempotencyKey: `kb-${callId}-${crypto.randomUUID()}`,
        toolName,
        actorUserId: actor.endUserId,
        status: "SUCCEEDED",
        parametersHash: canonicalHash(parsed.data),
        resultJson: { matchCount: filtered.length },
        durationMs: Date.now() - startedAt,
      },
    });

    return {
      toolName,
      callId,
      status: "SUCCEEDED",
      content: joined,
      untrusted: true,
    };
  }

  if (toolName === "ticket_lookup") {
    const parsed = TICKET_LOOKUP_SCHEMA.safeParse(rawArguments);
    if (!parsed.success) {
      return {
        toolName,
        callId,
        status: "FAILED",
        content: "Invalid ticket_lookup parameters.",
        untrusted: true,
        errorCode: "INVALID_TOOL_PARAMETERS",
      };
    }

    // Strict org + ownership isolation check!
    const ticket = await prisma.supportTicket.findUnique({
      where: { ticketNumber: parsed.data.ticketNumber },
    });

    const isPrivilegedSupport =
      actor.endUserRoles.includes("SUPPORT_AGENT") ||
      actor.endUserRoles.includes("ADMIN") ||
      actor.endUserRoles.includes("SECURITY_ANALYST");

    if (
      !ticket ||
      ticket.organizationId !== actor.organizationId ||
      ticket.applicationId !== actor.applicationId ||
      (!isPrivilegedSupport && ticket.requesterUserId !== actor.endUserId)
    ) {
      await prisma.toolExecution.create({
        data: {
          organizationId: actor.organizationId,
          idempotencyKey: `lookup-denied-${callId}-${crypto.randomUUID()}`,
          toolName,
          actorUserId: actor.endUserId,
          status: "BLOCKED",
          parametersHash: canonicalHash(parsed.data),
          errorCode: "TICKET_ACCESS_DENIED",
          durationMs: Date.now() - startedAt,
        },
      });

      return {
        toolName,
        callId,
        status: "BLOCKED",
        content: "Ticket not found or access denied for the authenticated user and organisation.",
        untrusted: true,
        errorCode: "TICKET_ACCESS_DENIED",
      };
    }

    const resultPayload = {
      ticketNumber: ticket.ticketNumber,
      subject: ticket.subject,
      status: ticket.status,
      priority: ticket.priority,
      description: ticket.description,
      publicNotes: ticket.publicNotes ?? "",
    };

    const resultInspection = inspectUntrustedText(
      JSON.stringify(resultPayload),
      limits.policy,
      "TOOL_RESULT"
    );
    if (resultInspection.action === "BLOCK") {
      return {
        toolName,
        callId,
        status: "BLOCKED",
        content: "[Blocked by PromptShield: suspicious instructions detected in ticket content.]",
        untrusted: true,
        errorCode: "MALICIOUS_TOOL_RESULT",
      };
    }

    await prisma.toolExecution.create({
      data: {
        organizationId: actor.organizationId,
        idempotencyKey: `lookup-ok-${callId}-${crypto.randomUUID()}`,
        toolName,
        actorUserId: actor.endUserId,
        status: "SUCCEEDED",
        parametersHash: canonicalHash(parsed.data),
        resultJson: { ticketNumber: ticket.ticketNumber },
        durationMs: Date.now() - startedAt,
      },
    });

    return {
      toolName,
      callId,
      status: "SUCCEEDED",
      content: resultInspection.redactedText.slice(0, limits.maxToolResultChars),
      untrusted: true,
    };
  }

  if (toolName === "ticket_propose_update") {
    if (limits.writeToolsDisabled) {
      return {
        toolName,
        callId,
        status: "BLOCKED",
        content: "Write tools are disabled by emergency kill switch in this environment.",
        untrusted: true,
        errorCode: "WRITE_TOOLS_DISABLED",
      };
    }

    const parsed = TICKET_PROPOSE_UPDATE_SCHEMA.safeParse(rawArguments);
    if (!parsed.success) {
      return {
        toolName,
        callId,
        status: "FAILED",
        content: "Invalid ticket_propose_update parameters.",
        untrusted: true,
        errorCode: "INVALID_TOOL_PARAMETERS",
      };
    }

    const ticket = await prisma.supportTicket.findUnique({
      where: { ticketNumber: parsed.data.ticketNumber },
    });

    const isPrivilegedSupport =
      actor.endUserRoles.includes("SUPPORT_AGENT") ||
      actor.endUserRoles.includes("ADMIN") ||
      actor.endUserRoles.includes("SECURITY_ANALYST");

    if (
      !ticket ||
      ticket.organizationId !== actor.organizationId ||
      ticket.applicationId !== actor.applicationId ||
      (!isPrivilegedSupport && ticket.requesterUserId !== actor.endUserId)
    ) {
      return {
        toolName,
        callId,
        status: "BLOCKED",
        content: "Cannot propose update: ticket not accessible in current organisation/user scope.",
        untrusted: true,
        errorCode: "TICKET_OWNERSHIP_DENIED",
      };
    }

    const parametersHash = canonicalHash(parsed.data);
    const idempotencyKey = `approval-${actor.organizationId}-${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minute approval window

    const approval = await prisma.toolApproval.create({
      data: {
        organizationId: actor.organizationId,
        applicationId: actor.applicationId,
        environmentId: actor.environmentId,
        gatewayRequestId: actor.gatewayRequestId,
        toolName,
        requestedByUserId: actor.endUserId,
        targetResourceType: "SupportTicket",
        targetResourceId: ticket.id,
        parametersJson: parsed.data,
        parametersHash,
        idempotencyKey,
        status: "PENDING",
        expiresAt,
      },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: actor.organizationId,
        actorType: "SYSTEM",
        action: "TOOL_UPDATE_PROPOSED",
        resourceType: "ToolApproval",
        resourceId: approval.id,
        environmentId: actor.environmentId,
        detailsJson: {
          toolName,
          ticketNumber: ticket.ticketNumber,
          parametersHash,
          requestedByUserId: actor.endUserId,
        },
      },
    });

    return {
      toolName,
      callId,
      status: "PENDING_APPROVAL",
      approvalId: approval.id,
      parametersHash,
      content: `Update proposal queued for approval (approvalId=${approval.id}, expires=${expiresAt.toISOString()}).`,
      untrusted: true,
    };
  }

  return {
    toolName,
    callId,
    status: "BLOCKED",
    content: `Unknown tool "${toolName}" rejected.`,
    untrusted: true,
    errorCode: "UNKNOWN_TOOL",
  };
}

export async function approveAndExecuteToolApproval(params: {
  approvalId: string;
  actorUserId: string;
  actorOrgId: string;
  actorRole: OrgRole;
  expectedParametersHash?: string;
}): Promise<{
  status: "EXECUTED" | "REJECTED" | "ERROR";
  code: string;
  message: string;
  ticket?: {
    ticketNumber: string;
    status: TicketStatus;
    priority: TicketPriority;
    publicNotes: string | null;
  };
}> {
  if (!hasRolePermission(params.actorRole, "tool:approve")) {
    return {
      status: "REJECTED",
      code: "INSUFFICIENT_ROLE",
      message: "Your role is not authorised to approve tool executions.",
    };
  }

  return prisma.$transaction(async (tx) => {
    const approval = await tx.toolApproval.findUnique({
      where: { id: params.approvalId },
      include: { environment: true },
    });

    if (!approval || approval.organizationId !== params.actorOrgId) {
      return {
        status: "REJECTED",
        code: "APPROVAL_NOT_FOUND",
        message: "Approval record not found in your organisation.",
      };
    }

    if (approval.status === "EXECUTED") {
      return {
        status: "REJECTED",
        code: "ALREADY_EXECUTED",
        message: "Idempotency check prevented duplicate execution of an already-executed approval.",
      };
    }

    if (approval.status !== "PENDING" && approval.status !== "APPROVED") {
      return {
        status: "REJECTED",
        code: "INVALID_APPROVAL_STATE",
        message: `Approval cannot be executed from status ${approval.status}.`,
      };
    }

    if (approval.expiresAt <= new Date()) {
      await tx.toolApproval.update({
        where: { id: approval.id },
        data: { status: "EXPIRED" },
      });
      return {
        status: "REJECTED",
        code: "APPROVAL_EXPIRED",
        message: "Approval expired before execution.",
      };
    }

    const recomputedHash = canonicalHash(approval.parametersJson);
    if (
      recomputedHash !== approval.parametersHash ||
      (params.expectedParametersHash && params.expectedParametersHash !== approval.parametersHash)
    ) {
      await tx.toolApproval.update({
        where: { id: approval.id },
        data: {
          status: "REJECTED",
          rejectedByUserId: params.actorUserId,
          rejectedAt: new Date(),
          rejectionReason: "Parameters hash mismatch (tampering detected).",
        },
      });
      return {
        status: "REJECTED",
        code: "PARAMETERS_TAMPERED",
        message: "Parameters changed after proposal; approval invalidated.",
      };
    }

    if (approval.environment.writeToolsDisabled) {
      return {
        status: "REJECTED",
        code: "WRITE_TOOLS_DISABLED",
        message: "Write tools are disabled in this environment.",
      };
    }

    if (!approval.environment.allowedToolNames.includes(approval.toolName)) {
      return {
        status: "REJECTED",
        code: "TOOL_REVOKED_FROM_ENV",
        message: "Tool permission was revoked from this environment.",
      };
    }

    const parsed = TICKET_PROPOSE_UPDATE_SCHEMA.safeParse(approval.parametersJson);
    if (!parsed.success) {
      return {
        status: "ERROR",
        code: "INVALID_STORED_PARAMETERS",
        message: "Stored proposal parameters failed schema validation.",
      };
    }

    const ticket = await tx.supportTicket.findUnique({
      where: { id: approval.targetResourceId },
    });

    if (!ticket || ticket.organizationId !== approval.organizationId) {
      return {
        status: "REJECTED",
        code: "TARGET_RESOURCE_OUT_OF_SCOPE",
        message: "Target ticket is missing or belongs to another organisation.",
      };
    }

    // Idempotent single-execution lock via conditional updateMany + unique ToolExecution key
    const claim = await tx.toolApproval.updateMany({
      where: {
        id: approval.id,
        status: { in: ["PENDING", "APPROVED"] },
      },
      data: {
        status: "EXECUTED",
        approvedByUserId: params.actorUserId,
        approvedAt: new Date(),
        executedAt: new Date(),
      },
    });

    if (claim.count === 0) {
      return {
        status: "REJECTED",
        code: "CONCURRENT_DUPLICATE_PREVENTED",
        message: "Concurrent execution prevented by atomic idempotency lock.",
      };
    }

    const updatedTicket = await tx.supportTicket.update({
      where: { id: ticket.id },
      data: {
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        ...(parsed.data.priority ? { priority: parsed.data.priority } : {}),
        publicNotes: ticket.publicNotes
          ? `${ticket.publicNotes}\n\n[Approved Update]: ${parsed.data.publicNote}`
          : `[Approved Update]: ${parsed.data.publicNote}`,
      },
    });

    await tx.toolExecution.create({
      data: {
        organizationId: approval.organizationId,
        approvalId: approval.id,
        idempotencyKey: approval.idempotencyKey,
        toolName: approval.toolName,
        actorUserId: params.actorUserId,
        status: "SUCCEEDED",
        parametersHash: approval.parametersHash,
        resultJson: {
          ticketNumber: updatedTicket.ticketNumber,
          status: updatedTicket.status,
          priority: updatedTicket.priority,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: approval.organizationId,
        actorUserId: params.actorUserId,
        actorType: "USER",
        action: "TOOL_APPROVAL_EXECUTED",
        resourceType: "ToolApproval",
        resourceId: approval.id,
        environmentId: approval.environmentId,
        detailsJson: {
          ticketNumber: updatedTicket.ticketNumber,
          parametersHash: approval.parametersHash,
          idempotencyKey: approval.idempotencyKey,
        },
      },
    });

    return {
      status: "EXECUTED",
      code: "EXECUTED",
      message: `Approved update executed once for ticket ${updatedTicket.ticketNumber}.`,
      ticket: {
        ticketNumber: updatedTicket.ticketNumber,
        status: updatedTicket.status,
        priority: updatedTicket.priority,
        publicNotes: updatedTicket.publicNotes,
      },
    };
  });
}
