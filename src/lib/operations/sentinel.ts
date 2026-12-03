import { prisma } from "../db";
import { getEnvConfig } from "../env";

export interface SentinelSecurityEvent {
  source: "promptshield";
  eventId: string;
  organizationId: string;
  environmentId: string | null;
  action: string;
  resourceType: string;
  timestamp: string;
  metadataOnly: true;
  details: Record<string, unknown>;
}

export function isSentinelExportConfigured(): boolean {
  const env = getEnvConfig();
  return Boolean(env.sentinelExportUrl && env.sentinelExportToken);
}

/**
 * Exports sanitized metadata-only security events to Sentinel Desk when explicitly configured.
 * Remains disabled unless SENTINEL_DESK_EXPORT_URL and SENTINEL_DESK_EXPORT_TOKEN are set.
 */
export async function exportSecurityEventsToSentinel(params: {
  organizationId: string;
  actorUserId: string;
  limit?: number;
}): Promise<{
  configured: boolean;
  exportedCount: number;
  statusMessage: string;
  previewEvents: SentinelSecurityEvent[];
}> {
  const env = getEnvConfig();
  const logs = await prisma.auditLog.findMany({
    where: { organizationId: params.organizationId },
    orderBy: { createdAt: "desc" },
    take: Math.min(params.limit ?? 25, 100),
  });

  const events: SentinelSecurityEvent[] = logs.map((l) => ({
    source: "promptshield",
    eventId: l.id,
    organizationId: l.organizationId,
    environmentId: l.environmentId,
    action: l.action,
    resourceType: l.resourceType,
    timestamp: l.createdAt.toISOString(),
    metadataOnly: true,
    details: (l.detailsJson as Record<string, unknown>) ?? {},
  }));

  if (!env.sentinelExportUrl || !env.sentinelExportToken) {
    return {
      configured: false,
      exportedCount: 0,
      statusMessage:
        "Sentinel Desk export is disabled. Configure SENTINEL_DESK_EXPORT_URL and SENTINEL_DESK_EXPORT_TOKEN to enable outbound push.",
      previewEvents: events.slice(0, 5),
    };
  }

  const parsedUrl = new URL(env.sentinelExportUrl);
  if (parsedUrl.protocol !== "https:" && parsedUrl.hostname !== "localhost" && parsedUrl.hostname !== "127.0.0.1") {
    throw new Error("SENTINEL_DESK_EXPORT_URL must use HTTPS (except localhost development).");
  }

  const resp = await fetch(parsedUrl.toString(), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.sentinelExportToken}`,
    },
    body: JSON.stringify({ events }),
  });

  if (!resp.ok) {
    throw new Error(`Sentinel Desk export failed with HTTP ${resp.status}.`);
  }

  await prisma.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      actorType: "USER",
      action: "SENTINEL_DESK_EXPORTED",
      resourceType: "AuditLog",
      detailsJson: { exportedCount: events.length },
    },
  });

  return {
    configured: true,
    exportedCount: events.length,
    statusMessage: `Exported ${events.length} sanitized security events to Sentinel Desk.`,
    previewEvents: events.slice(0, 5),
  };
}
