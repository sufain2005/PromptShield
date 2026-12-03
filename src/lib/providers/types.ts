import type { PromptContextEnvelope } from "../security/guardrails";

export type ProviderModeLabel = "MOCK_MODE" | "LIVE_PROVIDER_MODE";

export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ProposedToolCall {
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ProviderInvokeRequest {
  modelName: string;
  envelope: PromptContextEnvelope;
  tools: ToolDeclaration[];
  maxOutputTokens: number;
  timeoutMs: number;
  structuredOutputSchema?: Record<string, unknown>;
  /**
   * Internal-only simulation hook used by unit/integration tests and isolated baseline evals.
   * Public gateway requests strip/reject any client-supplied simulation fields.
   */
  internalTestHook?: {
    simulateFailure?: "PROVIDER_ERROR" | "TIMEOUT" | "MODEL_REFUSAL";
    syntheticCanary?: string;
    unprotectedBaseline?: boolean;
  };
}

export interface ProviderInvokeResult {
  status: "OK" | "MODEL_REFUSAL" | "PROVIDER_ERROR" | "TIMEOUT";
  modeLabel: ProviderModeLabel;
  providerKey: "mock" | "google-gemini";
  modelName: string;
  text: string;
  proposedToolCalls: ProposedToolCall[];
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  refusalReason?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface ProviderAdapter {
  readonly providerKey: "mock" | "google-gemini";
  readonly modeLabel: ProviderModeLabel;
  invoke(req: ProviderInvokeRequest): Promise<ProviderInvokeResult>;
}
