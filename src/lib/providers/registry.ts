import { decryptSecret } from "../crypto";
import { prisma } from "../db";
import { getEnvConfig } from "../env";
import { APPROVED_PROVIDERS } from "../pricing";
import { GeminiProviderAdapter } from "./gemini-adapter";
import { MockProviderAdapter } from "./mock-adapter";
import type { ProviderAdapter } from "./types";

export async function resolveProviderAdapter(params: {
  providerKey: string;
  modelName: string;
  organizationId?: string;
}): Promise<{ adapter: ProviderAdapter; isConfigured: boolean; configNote: string }> {
  const { providerKey, modelName, organizationId } = params;

  if (providerKey === "mock") {
    const allowedModels = APPROVED_PROVIDERS.mock.models as readonly string[];
    if (!allowedModels.includes(modelName)) {
      throw new Error(`Model "${modelName}" is not allowlisted for mock provider.`);
    }
    return {
      adapter: new MockProviderAdapter(),
      isConfigured: true,
      configNote: "Deterministic local Mock Mode active.",
    };
  }

  if (providerKey === "google-gemini") {
    const allowedModels = APPROVED_PROVIDERS["google-gemini"].models as readonly string[];
    if (!allowedModels.includes(modelName)) {
      throw new Error(`Model "${modelName}" is not allowlisted for google-gemini provider.`);
    }

    let apiKey = getEnvConfig().geminiApiKey;

    if (!apiKey && organizationId) {
      const cred = await prisma.providerCredential.findFirst({
        where: {
          organizationId,
          providerKey: "google-gemini",
          status: "ACTIVE",
        },
        orderBy: { updatedAt: "desc" },
      });

      if (cred) {
        apiKey = decryptSecret(cred.encryptedSecret);
        await prisma.providerCredential.update({
          where: { id: cred.id },
          data: { lastAccessedAt: new Date() },
        });
      }
    }

    if (!apiKey) {
      return {
        adapter: new MockProviderAdapter(),
        isConfigured: false,
        configNote:
          "Live Gemini provider selected, but no GEMINI_API_KEY or encrypted ProviderCredential is configured.",
      };
    }

    return {
      adapter: new GeminiProviderAdapter(apiKey),
      isConfigured: true,
      configNote: "Live Gemini provider configured via @google/genai allowlisted SDK.",
    };
  }

  throw new Error(`Provider "${providerKey}" is not in the controlled provider allowlist.`);
}
