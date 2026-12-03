export interface ModelPricingEntry {
  providerKey: "mock" | "google-gemini";
  modelName: string;
  inputPer1MTokensUsd: number;
  outputPer1MTokensUsd: number;
  pricingVerifiedDate: string;
  notes: string;
  isSyntheticPricing: boolean;
}

/**
 * Dated pricing reference table.
 * Live model costs are estimates based on published tier schedules and should be
 * reconciled against billing exports from the provider console.
 */
export const MODEL_PRICING_TABLE: Record<string, ModelPricingEntry> = {
  "mock-support-v1": {
    providerKey: "mock",
    modelName: "mock-support-v1",
    inputPer1MTokensUsd: 0.1,
    outputPer1MTokensUsd: 0.4,
    pricingVerifiedDate: "2026-12-01",
    notes: "Synthetic placeholder rate for local budget simulation in Mock Mode.",
    isSyntheticPricing: true,
  },
  "gemini-4-hydrogen": {
    providerKey: "google-gemini",
    modelName: "gemini-4-hydrogen",
    inputPer1MTokensUsd: 0.5,
    outputPer1MTokensUsd: 2.0,
    pricingVerifiedDate: "2026-12-01",
    notes: "Estimated Gemini 4 Hydrogen API rate; verify against current Google AI Studio pricing.",
    isSyntheticPricing: false,
  },
  "gemini-4-argon": {
    providerKey: "google-gemini",
    modelName: "gemini-4-argon",
    inputPer1MTokensUsd: 0.25,
    outputPer1MTokensUsd: 1.0,
    pricingVerifiedDate: "2026-12-01",
    notes: "Estimated Gemini 4 Argon API rate; verify against current Google AI Studio pricing.",
    isSyntheticPricing: false,
  },
  "gemini-3.5-flash-lite": {
    providerKey: "google-gemini",
    modelName: "gemini-3.5-flash-lite",
    inputPer1MTokensUsd: 0.075,
    outputPer1MTokensUsd: 0.3,
    pricingVerifiedDate: "2026-12-01",
    notes: "Estimated Gemini 3.5 Flash-Lite API rate; verify against current Google AI Studio pricing.",
    isSyntheticPricing: false,
  },
};

export const APPROVED_PROVIDERS = {
  mock: {
    label: "Deterministic Mock Adapter",
    endpointAllowlist: ["local://mock-provider"],
    models: ["mock-support-v1"],
  },
  "google-gemini": {
    label: "Google Gemini API (@google/genai)",
    endpointAllowlist: ["https://generativelanguage.googleapis.com"],
    models: ["gemini-4-hydrogen", "gemini-4-argon", "gemini-3.5-flash-lite"],
  },
} as const;

export function estimateCostUsd(
  modelName: string,
  inputTokens: number,
  outputTokens: number
): {
  estimatedCostUsd: number;
  pricingVerifiedDate: string;
  isSyntheticPricing: boolean;
} {
  const entry = MODEL_PRICING_TABLE[modelName] ?? MODEL_PRICING_TABLE["mock-support-v1"];
  const inputCost = (Math.max(0, inputTokens) / 1_000_000) * entry.inputPer1MTokensUsd;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * entry.outputPer1MTokensUsd;
  return {
    estimatedCostUsd: Number((inputCost + outputCost).toFixed(8)),
    pricingVerifiedDate: entry.pricingVerifiedDate,
    isSyntheticPricing: entry.isSyntheticPricing,
  };
}
