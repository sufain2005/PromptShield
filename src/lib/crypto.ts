import crypto from "node:crypto";
import { getEnvConfig } from "./env";

function getKeyBuffer(hexKey?: string): Buffer {
  const keyHex = hexKey ?? getEnvConfig().encryptionKeyHex;
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error("Encryption key must be a 64-character hex string (256-bit).");
  }
  return Buffer.from(keyHex, "hex");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Compare against dummy buffer to keep timing uniform before returning false.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateApiKey(envTag: "dev" | "stg" | "live" = "dev"): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const prefixToken = crypto.randomBytes(4).toString("hex");
  const secretToken = crypto.randomBytes(24).toString("hex");
  const keyPrefix = `ps_${envTag}_${prefixToken}`;
  const rawKey = `${keyPrefix}_${secretToken}`;
  return {
    rawKey,
    keyPrefix,
    keyHash: hashApiKey(rawKey),
  };
}

export function hashApiKey(rawKey: string): string {
  const pepper = getEnvConfig().apiKeyPepper;
  return crypto.createHmac("sha256", pepper).update(rawKey, "utf8").digest("hex");
}

export function encryptSecret(plaintext: string, keyVersion = 1, customHexKey?: string): string {
  const key = getKeyBuffer(customHexKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v${keyVersion}:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(envelope: string, customHexKey?: string): string {
  const parts = envelope.split(":");
  if (parts.length !== 4 || !parts[0].startsWith("v")) {
    throw new Error("Invalid encrypted secret envelope format.");
  }
  const [, ivHex, tagHex, dataHex] = parts;
  const key = getKeyBuffer(customHexKey);
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const encrypted = Buffer.from(dataHex, "hex");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function canonicalHash(value: unknown): string {
  return crypto.createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export interface DelegationTokenClaims {
  sub: string;
  orgId: string;
  envId: string;
  accessTier: "PUBLIC" | "CUSTOMER" | "INTERNAL" | "RESTRICTED";
  roles: string[];
  iat: number;
  exp: number;
  jti: string;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

export function signDelegationToken(
  claims: Omit<DelegationTokenClaims, "iat" | "exp" | "jti"> & { ttlSeconds?: number },
  secret: string
): string {
  const now = Math.floor(Date.now() / 1000);
  const ttl = Math.min(Math.max(claims.ttlSeconds ?? 300, 30), 900);
  const fullClaims: DelegationTokenClaims = {
    sub: claims.sub,
    orgId: claims.orgId,
    envId: claims.envId,
    accessTier: claims.accessTier,
    roles: claims.roles,
    iat: now,
    exp: now + ttl,
    jti: crypto.randomUUID(),
  };

  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "PS-DELEGATION" }));
  const payload = base64UrlEncode(JSON.stringify(fullClaims));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.createHmac("sha256", secret).update(signingInput, "utf8").digest("base64url");
  return `${signingInput}.${sig}`;
}

export function verifyDelegationToken(
  token: string,
  secret: string,
  expectedOrgId: string,
  expectedEnvId: string
): { valid: true; claims: DelegationTokenClaims } | { valid: false; error: string } {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { valid: false, error: "MALFORMED_DELEGATION_TOKEN" };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; typ?: string };
  try {
    header = JSON.parse(base64UrlDecode(headerB64));
  } catch {
    return { valid: false, error: "INVALID_TOKEN_HEADER" };
  }
  if (header.alg !== "HS256" || header.typ !== "PS-DELEGATION") {
    return { valid: false, error: "UNSUPPORTED_TOKEN_ALGORITHM" };
  }

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`${headerB64}.${payloadB64}`, "utf8")
    .digest("base64url");

  if (!constantTimeEqual(sigB64, expectedSig)) {
    return { valid: false, error: "INVALID_DELEGATION_SIGNATURE" };
  }

  let claims: DelegationTokenClaims;
  try {
    claims = JSON.parse(base64UrlDecode(payloadB64));
  } catch {
    return { valid: false, error: "INVALID_TOKEN_PAYLOAD" };
  }

  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= now) {
    return { valid: false, error: "DELEGATION_TOKEN_EXPIRED" };
  }
  if (typeof claims.iat !== "number" || claims.iat > now + 30) {
    return { valid: false, error: "DELEGATION_TOKEN_NOT_YET_VALID" };
  }
  if (!claims.sub || typeof claims.sub !== "string") {
    return { valid: false, error: "MISSING_END_USER_SUB" };
  }
  if (claims.orgId !== expectedOrgId || claims.envId !== expectedEnvId) {
    return { valid: false, error: "DELEGATION_SCOPE_MISMATCH" };
  }

  const validTiers = new Set(["PUBLIC", "CUSTOMER", "INTERNAL", "RESTRICTED"]);
  if (!validTiers.has(claims.accessTier)) {
    return { valid: false, error: "INVALID_ACCESS_TIER" };
  }

  return { valid: true, claims };
}
