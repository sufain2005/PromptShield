import type { AccessTier, OrgRole } from "@prisma/client";
import { sha256Hex } from "../crypto";

export type ConsolePermission =
  | "org:read"
  | "org:manage"
  | "app:write"
  | "key:manage"
  | "credential:manage"
  | "policy:draft"
  | "policy:approve"
  | "policy:activate"
  | "policy:rollback"
  | "knowledge:write"
  | "tool:approve"
  | "tool:killswitch"
  | "eval:run"
  | "audit:read"
  | "data:export_delete"
  | "playground:use";

const ROLE_PERMISSIONS: Record<OrgRole, ReadonlySet<ConsolePermission>> = {
  ADMIN: new Set<ConsolePermission>([
    "org:read",
    "org:manage",
    "app:write",
    "key:manage",
    "credential:manage",
    "policy:draft",
    "policy:approve",
    "policy:activate",
    "policy:rollback",
    "knowledge:write",
    "tool:approve",
    "tool:killswitch",
    "eval:run",
    "audit:read",
    "data:export_delete",
    "playground:use",
  ]),
  APP_DEVELOPER: new Set<ConsolePermission>([
    "org:read",
    "app:write",
    "key:manage",
    "policy:draft",
    "knowledge:write",
    "eval:run",
    "playground:use",
  ]),
  SECURITY_ANALYST: new Set<ConsolePermission>([
    "org:read",
    "policy:draft",
    "policy:approve",
    "policy:activate",
    "policy:rollback",
    "tool:approve",
    "tool:killswitch",
    "eval:run",
    "audit:read",
    "playground:use",
  ]),
  VIEWER: new Set<ConsolePermission>(["org:read"]),
};

export function hasRolePermission(role: OrgRole, permission: ConsolePermission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

const TIER_RANK: Record<AccessTier, number> = {
  PUBLIC: 0,
  CUSTOMER: 1,
  INTERNAL: 2,
  RESTRICTED: 3,
};

export function canAccessTier(userTier: AccessTier, resourceTier: AccessTier): boolean {
  return TIER_RANK[userTier] >= TIER_RANK[resourceTier];
}

export function allowedTiersFor(userTier: AccessTier): AccessTier[] {
  return (Object.keys(TIER_RANK) as AccessTier[]).filter(
    (tier) => TIER_RANK[userTier] >= TIER_RANK[tier]
  );
}

/**
 * Generates a strict tenant-, environment-, user-, policy-, and tier-scoped cache key.
 * Caches are never shared across organisations, applications, users, or differing access tiers.
 */
export function buildIsolatedCacheKey(params: {
  organizationId: string;
  applicationId: string;
  environmentId: string;
  endUserId: string;
  policyVersionId: string;
  accessTier: AccessTier;
  query: string;
}): string {
  const queryHash = sha256Hex(params.query.trim().toLowerCase());
  return [
    params.organizationId,
    params.applicationId,
    params.environmentId,
    params.endUserId,
    params.policyVersionId,
    params.accessTier,
    queryHash,
  ].join(":");
}
