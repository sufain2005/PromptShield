import type { Membership, Organization, OrgRole } from "@prisma/client";
import { headers } from "next/headers";
import { auth } from "./auth";
import { prisma } from "./db";
import { hasRolePermission, type ConsolePermission } from "./security/access-control";

export interface AuthenticatedConsoleContext {
  user: {
    id: string;
    email: string;
    name: string;
    twoFactorEnabled: boolean;
  };
  memberships: Array<Membership & { organization: Organization }>;
  activeOrgId: string;
  activeMembership: Membership & { organization: Organization };
}

export async function getConsoleContext(
  requestedOrgId?: string | null
): Promise<AuthenticatedConsoleContext | null> {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });
    if (!session?.user) {
      return null;
    }

    const memberships = await prisma.membership.findMany({
      where: { userId: session.user.id },
      include: { organization: true },
      orderBy: { createdAt: "asc" },
    });

    if (memberships.length === 0) {
      return null;
    }

    const activeMembership =
      (requestedOrgId ? memberships.find((m) => m.organizationId === requestedOrgId) : undefined) ??
      memberships[0];

    return {
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
        twoFactorEnabled: Boolean(
          (session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled
        ),
      },
      memberships,
      activeOrgId: activeMembership.organizationId,
      activeMembership,
    };
  } catch {
    return null;
  }
}

export class AuthorizationError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 403, code = "FORBIDDEN") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export async function requireConsolePermission(params: {
  permission: ConsolePermission;
  organizationId?: string | null;
  applicationId?: string | null;
  environmentId?: string | null;
}): Promise<AuthenticatedConsoleContext> {
  const ctx = await getConsoleContext(params.organizationId);
  if (!ctx) {
    throw new AuthorizationError("Authentication required.", 401, "UNAUTHENTICATED");
  }

  const membership = ctx.activeMembership;
  if (params.organizationId && membership.organizationId !== params.organizationId) {
    throw new AuthorizationError("Cross-organisation access denied.", 403, "ORG_ISOLATION_DENIED");
  }

  if (membership.applicationId && params.applicationId && membership.applicationId !== params.applicationId) {
    throw new AuthorizationError("Application scope denied.", 403, "APP_SCOPE_DENIED");
  }

  if (membership.environmentId && params.environmentId && membership.environmentId !== params.environmentId) {
    throw new AuthorizationError("Environment scope denied.", 403, "ENV_SCOPE_DENIED");
  }

  if (!hasRolePermission(membership.role as OrgRole, params.permission)) {
    throw new AuthorizationError(
      `Role ${membership.role} lacks permission ${params.permission}.`,
      403,
      "INSUFFICIENT_ROLE"
    );
  }

  return ctx;
}
