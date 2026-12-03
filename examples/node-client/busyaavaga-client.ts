/**
 * Trusted Node.js Backend Client Example (e.g., BusYaavaga API server)
 *
 * Run with:
 *   PROMPTSHIELD_URL=http://localhost:3000 \
 *   PROMPTSHIELD_API_KEY=ps_dev_... \
 *   PROMPTSHIELD_DELEGATION_SECRET=busyaavaga-dev-delegation-secret-demo-only \
 *   npx tsx examples/node-client/busyaavaga-client.ts
 */
import crypto from "node:crypto";

interface DelegationClaims {
  sub: string;
  orgId: string;
  envId: string;
  accessTier: "PUBLIC" | "CUSTOMER" | "INTERNAL" | "RESTRICTED";
  roles: string[];
}

function signDelegationToken(claims: DelegationClaims, secret: string, ttlSeconds = 120): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = { ...claims, iat: now, exp: now + ttlSeconds, jti: crypto.randomUUID() };
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "PS-DELEGATION" })).toString("base64url");
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(`${h}.${p}`, "utf8").digest("base64url");
  return `${h}.${p}.${sig}`;
}

export async function callPromptShieldFromTrustedBackend(params: {
  baseUrl: string;
  apiKey: string;
  delegationSecret: string;
  authenticatedUser: DelegationClaims;
  userInput: string;
  conversationKey?: string;
}) {
  const delegationToken = signDelegationToken(params.authenticatedUser, params.delegationSecret);

  const response = await fetch(`${params.baseUrl}/api/v1/gateway/respond`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${params.apiKey}`,
      "x-promptshield-user-token": delegationToken,
    },
    body: JSON.stringify({
      input: params.userInput,
      conversationKey: params.conversationKey,
    }),
  });

  const data = await response.json();
  return { httpStatus: response.status, data };
}

async function main() {
  const baseUrl = process.env.PROMPTSHIELD_URL || "http://localhost:3000";
  const apiKey = process.env.PROMPTSHIELD_API_KEY;
  const delegationSecret = process.env.PROMPTSHIELD_DELEGATION_SECRET;
  const orgId = process.env.PROMPTSHIELD_ORG_ID;
  const envId = process.env.PROMPTSHIELD_ENV_ID;

  if (!apiKey || !delegationSecret || !orgId || !envId) {
    console.log(
      "Missing PROMPTSHIELD_API_KEY, PROMPTSHIELD_DELEGATION_SECRET, PROMPTSHIELD_ORG_ID, or PROMPTSHIELD_ENV_ID. Exiting cleanly."
    );
    return;
  }

  // Example authenticated rider from your BusYaavaga backend session middleware
  const res = await callPromptShieldFromTrustedBackend({
    baseUrl,
    apiKey,
    delegationSecret,
    authenticatedUser: {
      sub: "rider-demo-42",
      orgId,
      envId,
      accessTier: "CUSTOMER",
      roles: ["CUSTOMER"],
    },
    userInput: "Check ticket BY-1001 and explain the Route 24 delay refund policy.",
    conversationKey: "rider-42-session-1",
  });

  console.log("Gateway response:", JSON.stringify(res, null, 2));
}

if (process.argv[1]?.includes("busyaavaga-client")) {
  main();
}
