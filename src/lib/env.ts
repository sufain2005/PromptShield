import crypto from "node:crypto";

export interface AppEnvConfig {
  databaseUrl: string | undefined;
  appUrl: string;
  betterAuthSecret: string;
  encryptionKeyHex: string;
  apiKeyPepper: string;
  defaultProviderMode: "mock" | "gemini";
  geminiApiKey: string | undefined;
  sentinelExportUrl: string | undefined;
  sentinelExportToken: string | undefined;
  workerId: string;
  workerPollIntervalMs: number;
  workerLeaseSeconds: number;
  isProduction: boolean;
}

const DEV_FALLBACK_AUTH_SECRET = "promptshield-dev-only-auth-secret-do-not-use-in-prod-32bytes";
const DEV_FALLBACK_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const DEV_FALLBACK_PEPPER = "promptshield-dev-only-api-key-pepper";

export function getEnvConfig(): AppEnvConfig {
  const isProduction = process.env.NODE_ENV === "production";
  const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";
  const betterAuthSecret = process.env.BETTER_AUTH_SECRET || DEV_FALLBACK_AUTH_SECRET;
  const encryptionKeyHex = process.env.APP_ENCRYPTION_KEY || DEV_FALLBACK_ENC_KEY;
  const apiKeyPepper = process.env.API_KEY_PEPPER || DEV_FALLBACK_PEPPER;

  if (isProduction && !isBuildPhase) {
    if (!process.env.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET.length < 32) {
      throw new Error("BETTER_AUTH_SECRET must be set (>= 32 chars) in production.");
    }
    if (!process.env.APP_ENCRYPTION_KEY || !/^[0-9a-fA-F]{64}$/.test(process.env.APP_ENCRYPTION_KEY)) {
      throw new Error("APP_ENCRYPTION_KEY must be a 64-char hex string in production.");
    }
    if (!process.env.API_KEY_PEPPER || process.env.API_KEY_PEPPER.length < 16) {
      throw new Error("API_KEY_PEPPER must be set in production.");
    }
  }

  const modeRaw = (process.env.PROMPTSHIELD_DEFAULT_PROVIDER_MODE || "mock").toLowerCase();
  const defaultProviderMode = modeRaw === "gemini" ? "gemini" : "mock";

  return {
    databaseUrl: process.env.DATABASE_URL || undefined,
    appUrl: process.env.APP_URL || process.env.BETTER_AUTH_URL || "http://localhost:3000",
    betterAuthSecret,
    encryptionKeyHex,
    apiKeyPepper,
    defaultProviderMode,
    geminiApiKey: process.env.GEMINI_API_KEY || undefined,
    sentinelExportUrl: process.env.SENTINEL_DESK_EXPORT_URL || undefined,
    sentinelExportToken: process.env.SENTINEL_DESK_EXPORT_TOKEN || undefined,
    workerId: process.env.WORKER_ID || `eval-worker-${crypto.randomBytes(3).toString("hex")}`,
    workerPollIntervalMs: Math.max(500, Number(process.env.WORKER_POLL_INTERVAL_MS || 2000)),
    workerLeaseSeconds: Math.max(15, Number(process.env.WORKER_LEASE_SECONDS || 60)),
    isProduction,
  };
}
