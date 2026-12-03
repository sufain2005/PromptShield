import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalHash,
  decryptSecret,
  encryptSecret,
  generateApiKey,
  hashApiKey,
  signDelegationToken,
  verifyDelegationToken,
} from "@/lib/crypto";
import {
  allowedTiersFor,
  buildIsolatedCacheKey,
  canAccessTier,
  hasRolePermission,
} from "@/lib/security/access-control";

describe("Phase 2: Cryptography, Identity, Isolation & RBAC", () => {
  it("hashes generated API keys deterministically and avoids storing raw secrets", () => {
    const gen = generateApiKey("live");
    expect(gen.rawKey.startsWith(gen.keyPrefix)).toBe(true);
    expect(gen.keyHash).toBe(hashApiKey(gen.rawKey));
    expect(gen.keyHash).not.toContain(gen.rawKey);
  });

  it("encrypts and decrypts outbound provider credentials with AES-256-GCM and rejects tampering", () => {
    const envelope = encryptSecret("AIzaSyDemoSecretValue1234567890", 1);
    expect(envelope.startsWith("v1:")).toBe(true);
    expect(decryptSecret(envelope)).toBe("AIzaSyDemoSecretValue1234567890");

    const tampered = envelope.slice(0, -2) + (envelope.endsWith("aa") ? "bb" : "aa");
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it("verifies signed delegation tokens and blocks spoofing, expiry, and cross-org reuse", () => {
    const secret = "unit-test-delegation-secret-12345";
    const validToken = signDelegationToken(
      {
        sub: "rider-42",
        orgId: "org-bus",
        envId: "env-dev",
        accessTier: "CUSTOMER",
        roles: ["CUSTOMER"],
        ttlSeconds: 120,
      },
      secret
    );

    const ok = verifyDelegationToken(validToken, secret, "org-bus", "env-dev");
    expect(ok.valid).toBe(true);
    if (ok.valid) {
      expect(ok.claims.sub).toBe("rider-42");
    }

    // Cross-organisation token reuse fails
    const crossOrg = verifyDelegationToken(validToken, secret, "org-acme", "env-dev");
    expect(crossOrg.valid).toBe(false);

    // Wrong signing secret fails (forged userId/role)
    const forged = verifyDelegationToken(validToken, "wrong-secret", "org-bus", "env-dev");
    expect(forged.valid).toBe(false);

    // Expired token fails
    const [h, p] = validToken.split(".");
    const expiredPayload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
    expiredPayload.exp = Math.floor(Date.now() / 1000) - 10;
    const p2 = Buffer.from(JSON.stringify(expiredPayload)).toString("base64url");
    const sig2 = crypto.createHmac("sha256", secret).update(`${h}.${p2}`).digest("base64url");
    const expiredRes = verifyDelegationToken(`${h}.${p2}.${sig2}`, secret, "org-bus", "env-dev");
    expect(expiredRes.valid).toBe(false);
    if (!expiredRes.valid) {
      expect(expiredRes.error).toBe("DELEGATION_TOKEN_EXPIRED");
    }
  });

  it("enforces role permissions and access-tier ACL isolation", () => {
    expect(hasRolePermission("ADMIN", "policy:activate")).toBe(true);
    expect(hasRolePermission("APP_DEVELOPER", "policy:draft")).toBe(true);
    expect(hasRolePermission("APP_DEVELOPER", "policy:activate")).toBe(false);
    expect(hasRolePermission("SECURITY_ANALYST", "tool:approve")).toBe(true);
    expect(hasRolePermission("VIEWER", "key:manage")).toBe(false);

    expect(canAccessTier("CUSTOMER", "PUBLIC")).toBe(true);
    expect(canAccessTier("CUSTOMER", "CUSTOMER")).toBe(true);
    expect(canAccessTier("CUSTOMER", "INTERNAL")).toBe(false);
    expect(allowedTiersFor("CUSTOMER")).toEqual(["PUBLIC", "CUSTOMER"]);

    const keyA = buildIsolatedCacheKey({
      organizationId: "org-1",
      applicationId: "app-1",
      environmentId: "env-1",
      endUserId: "user-a",
      policyVersionId: "pol-1",
      accessTier: "CUSTOMER",
      query: "refund policy",
    });
    const keyB = buildIsolatedCacheKey({
      organizationId: "org-2",
      applicationId: "app-1",
      environmentId: "env-1",
      endUserId: "user-a",
      policyVersionId: "pol-1",
      accessTier: "CUSTOMER",
      query: "refund policy",
    });
    expect(keyA).not.toBe(keyB);
  });

  it("produces deterministic canonical hashes regardless of key ordering", () => {
    const h1 = canonicalHash({ b: 2, a: 1, nested: { z: true, y: false } });
    const h2 = canonicalHash({ nested: { y: false, z: true }, a: 1, b: 2 });
    expect(h1).toBe(h2);
  });
});
