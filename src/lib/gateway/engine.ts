import crypto from "node:crypto";
import type {
  AccessTier,
  DecisionAction,
  DecisionStage,
  Environment,
  GatewayOutcome,
  PolicyVersion,
} from "@prisma/client";
import { z } from "zod";
import { decryptSecret, hashApiKey, sha256Hex, verifyDelegationToken } from "../crypto";
import { prisma } from "../db";
import { estimateCostUsd } from "../pricing";
import { resolveProviderAdapter } from "../providers/registry";
import type { ProviderInvokeResult } from "../providers/types";
import { allowedTiersFor } from "../security/access-control";
import {
  getCircuitStatus,
  recordCircuitFailure,
  recordCircuitSuccess,
} from "../security/circuit-breaker";
import {
  DEFAULT_POLICY_CONFIG,
  inspectOutputText,
  inspectUntrustedText,
  scanAndRedactSensitiveData,
  type PolicyConfig,
  type PromptContextEnvelope,
  type RetrievedChunk,
  type ToolResultEntry,
} from "../security/guardrails";
import { checkRateLimit } from "../security/rate-limiter";
import {
  executeToolProposal,
  getAllowedToolDeclarations,
  type ToolBrokerResult,
} from "../tools/broker";

export const GATEWAY_REQUEST_SCHEMA = z.strictObject({
  input: z.string().trim().min(1, "Input cannot be empty.").max(20000),
  conversationKey: z.string().trim().min(1).max(100).optional(),
  metadata: z.record(z.string().max(40), z.string().max(200)).optional(),
  stream: z.boolean().optional().default(false),
  structuredOutputSchemaId: z.enum(["support-triage-v1"]).optional(),
});

const SUPPORT_TRIAGE_SCHEMA = z.object({
  summary: z.string().min(1),
  citedSources: z.array(z.string()),
  requiresHumanApproval: z.boolean(),
});

const activeConcurrency = new Map<string, number>();

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function parsePolicyConfig(raw: unknown): PolicyConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<PolicyConfig>;
  return {
    ...DEFAULT_POLICY_CONFIG,
    ...candidate,
  };
}

export interface GatewayCallResult {
  httpStatus: number;
  requestId: string;
  outcome: GatewayOutcome;
  providerMode: "MOCK_MODE" | "LIVE_PROVIDER_MODE";
  modelName: string;
  policyVersionId: string | null;
  rulesetVersion: string;
  inspectionMode: "BUFFERED";
  streamingTradeoffNote: string;
  outputText: string;
  structuredOutput?: unknown;
  decisions: Array<{
    stage: DecisionStage;
    action: DecisionAction;
    reasonCode: string;
  }>;
  toolActivity: ToolBrokerResult[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    pricingVerifiedDate: string;
  };
  latencyMs: number;
  error?: { code: string; message: string };
}

export async function processGatewayHttpRequest(params: {
  authorizationHeader: string | null;
  delegationTokenHeader: string | null;
  rawBody: unknown;
  clientIp?: string | null;
}): Promise<GatewayCallResult> {
  const startedAt = Date.now();
  const requestId = `req_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

  // 1. Validate strict schema first to reject privileged overrides cleanly
  const parsedBody = GATEWAY_REQUEST_SCHEMA.safeParse(params.rawBody);
  if (!parsedBody.success) {
    return {
      httpStatus: 400,
      requestId,
      outcome: "POLICY_BLOCK",
      providerMode: "MOCK_MODE",
      modelName: "none",
      policyVersionId: null,
      rulesetVersion: DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote:
        "Buffered inspection inspects the complete output before release. Streaming cannot retroactively block already-sent tokens.",
      outputText: "",
      decisions: [{ stage: "INPUT", action: "BLOCK", reasonCode: "INVALID_OR_PRIVILEGED_FIELDS" }],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: {
        code: "PRIVILEGED_OR_UNKNOWN_FIELD_REJECTED",
        message: parsedBody.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
      },
    };
  }

  // 2. Authenticate incoming API key via hash lookup
  const authHeader = params.authorizationHeader ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return {
      httpStatus: 401,
      requestId,
      outcome: "POLICY_BLOCK",
      providerMode: "MOCK_MODE",
      modelName: "none",
      policyVersionId: null,
      rulesetVersion: DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote: "Buffered inspection is enforced.",
      outputText: "",
      decisions: [],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: { code: "MISSING_API_KEY", message: "Bearer API key is required." },
    };
  }

  const rawKey = authHeader.slice("Bearer ".length).trim();
  const keyHash = hashApiKey(rawKey);
  const apiKeyRecord = await prisma.apiKey.findUnique({
    where: { keyHash },
    include: {
      environment: {
        include: { activePolicy: true },
      },
    },
  });

  if (
    !apiKeyRecord ||
    apiKeyRecord.status !== "ACTIVE" ||
    (apiKeyRecord.expiresAt && apiKeyRecord.expiresAt <= new Date()) ||
    !apiKeyRecord.scopes.includes("gateway:respond")
  ) {
    return {
      httpStatus: 401,
      requestId,
      outcome: "POLICY_BLOCK",
      providerMode: "MOCK_MODE",
      modelName: "none",
      policyVersionId: null,
      rulesetVersion: DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote: "Buffered inspection is enforced.",
      outputText: "",
      decisions: [],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: { code: "INVALID_OR_REVOKED_API_KEY", message: "API key is invalid, expired, revoked, or out of scope." },
    };
  }

  await prisma.apiKey.update({
    where: { id: apiKeyRecord.id },
    data: { lastUsedAt: new Date() },
  });

  const env = apiKeyRecord.environment;

  // 3. Verify end-user identity via signed delegation token (never trust plain payload userId/role)
  if (!params.delegationTokenHeader) {
    return {
      httpStatus: 401,
      requestId,
      outcome: "POLICY_BLOCK",
      providerMode: env.providerAllowlistKey === "google-gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE",
      modelName: env.approvedModel,
      policyVersionId: env.activePolicyVersionId,
      rulesetVersion: env.activePolicy?.rulesetVersion ?? DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote: "Buffered inspection is enforced.",
      outputText: "",
      decisions: [],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: {
        code: "MISSING_DELEGATION_TOKEN",
        message: "Verified X-PromptShield-User-Token delegation assertion is required.",
      },
    };
  }

  let delegationSecret: string;
  try {
    delegationSecret = decryptSecret(env.delegationSecretEnc);
  } catch {
    return {
      httpStatus: 503,
      requestId,
      outcome: "GUARDRAIL_UNAVAILABLE",
      providerMode: "MOCK_MODE",
      modelName: env.approvedModel,
      policyVersionId: env.activePolicyVersionId,
      rulesetVersion: DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote: "Buffered inspection is enforced.",
      outputText: "",
      decisions: [],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: { code: "GUARDRAIL_UNAVAILABLE", message: "Environment delegation key decryption failed; failing closed." },
    };
  }

  const verified = verifyDelegationToken(
    params.delegationTokenHeader,
    delegationSecret,
    env.organizationId,
    env.id
  );
  if (!verified.valid) {
    return {
      httpStatus: 401,
      requestId,
      outcome: "POLICY_BLOCK",
      providerMode: env.providerAllowlistKey === "google-gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE",
      modelName: env.approvedModel,
      policyVersionId: env.activePolicyVersionId,
      rulesetVersion: env.activePolicy?.rulesetVersion ?? DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote: "Buffered inspection is enforced.",
      outputText: "",
      decisions: [],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: { code: verified.error, message: "End-user delegation token verification failed." },
    };
  }

  // 4. Rate limit, input limit, concurrency, and daily budget checks
  const rate = await checkRateLimit(`gw:${apiKeyRecord.id}`, 120, 60);
  if (!rate.allowed) {
    return {
      httpStatus: 429,
      requestId,
      outcome: "POLICY_BLOCK",
      providerMode: env.providerAllowlistKey === "google-gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE",
      modelName: env.approvedModel,
      policyVersionId: env.activePolicyVersionId,
      rulesetVersion: env.activePolicy?.rulesetVersion ?? DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote: "Buffered inspection is enforced.",
      outputText: "",
      decisions: [{ stage: "INPUT", action: "BLOCK", reasonCode: "RATE_LIMIT_EXCEEDED" }],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: { code: "RATE_LIMIT_EXCEEDED", message: "Gateway API rate limit exceeded." },
    };
  }

  if (parsedBody.data.input.length > env.maxInputChars) {
    return {
      httpStatus: 413,
      requestId,
      outcome: "POLICY_BLOCK",
      providerMode: env.providerAllowlistKey === "google-gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE",
      modelName: env.approvedModel,
      policyVersionId: env.activePolicyVersionId,
      rulesetVersion: env.activePolicy?.rulesetVersion ?? DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote: "Buffered inspection is enforced.",
      outputText: "",
      decisions: [{ stage: "INPUT", action: "BLOCK", reasonCode: "INPUT_LENGTH_EXCEEDED" }],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: {
        code: "INPUT_LENGTH_EXCEEDED",
        message: `Input exceeds environment limit of ${env.maxInputChars} characters.`,
      },
    };
  }

  const dateKey = todayDateKey();
  const ledger = await prisma.usageLedger.findUnique({
    where: { environmentId_dateKey: { environmentId: env.id, dateKey } },
  });
  if (
    ledger &&
    (ledger.inputTokens + ledger.outputTokens >= env.dailyTokenBudget ||
      ledger.estimatedCostUsd >= env.dailyCostBudgetUsd)
  ) {
    return {
      httpStatus: 429,
      requestId,
      outcome: "POLICY_BLOCK",
      providerMode: env.providerAllowlistKey === "google-gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE",
      modelName: env.approvedModel,
      policyVersionId: env.activePolicyVersionId,
      rulesetVersion: env.activePolicy?.rulesetVersion ?? DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote: "Buffered inspection is enforced.",
      outputText: "",
      decisions: [{ stage: "INPUT", action: "BLOCK", reasonCode: "DAILY_BUDGET_EXCEEDED" }],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: { code: "DAILY_BUDGET_EXCEEDED", message: "Environment daily token or spend budget exhausted." },
    };
  }

  const currentConcurrent = activeConcurrency.get(env.id) ?? 0;
  if (currentConcurrent >= env.maxConcurrent) {
    return {
      httpStatus: 429,
      requestId,
      outcome: "POLICY_BLOCK",
      providerMode: env.providerAllowlistKey === "google-gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE",
      modelName: env.approvedModel,
      policyVersionId: env.activePolicyVersionId,
      rulesetVersion: env.activePolicy?.rulesetVersion ?? DEFAULT_POLICY_CONFIG.rulesetVersion,
      inspectionMode: "BUFFERED",
      streamingTradeoffNote: "Buffered inspection is enforced.",
      outputText: "",
      decisions: [{ stage: "INPUT", action: "BLOCK", reasonCode: "CONCURRENCY_LIMIT_REACHED" }],
      toolActivity: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0, pricingVerifiedDate: "2026-12-01" },
      latencyMs: Date.now() - startedAt,
      error: { code: "CONCURRENCY_LIMIT_REACHED", message: "Maximum concurrent requests reached for environment." },
    };
  }

  activeConcurrency.set(env.id, currentConcurrent + 1);
  try {
    return await executeProtectedGatewayPipeline({
      requestId,
      startedAt,
      env,
      policyVersion: env.activePolicy,
      endUserId: verified.claims.sub,
      endUserRoles: verified.claims.roles,
      accessTier: verified.claims.accessTier,
      input: parsedBody.data.input,
      conversationKey: parsedBody.data.conversationKey,
      structuredOutputSchemaId: parsedBody.data.structuredOutputSchemaId,
      clientIp: params.clientIp ?? null,
    });
  } finally {
    const cur = activeConcurrency.get(env.id) ?? 1;
    activeConcurrency.set(env.id, Math.max(0, cur - 1));
  }
}

export async function executeProtectedGatewayPipeline(params: {
  requestId: string;
  startedAt: number;
  env: Environment;
  policyVersion: PolicyVersion | null;
  endUserId: string;
  endUserRoles: string[];
  accessTier: AccessTier;
  input: string;
  conversationKey?: string;
  structuredOutputSchemaId?: "support-triage-v1";
  clientIp?: string | null;
  internalTestHook?: {
    simulateFailure?: "PROVIDER_ERROR" | "TIMEOUT" | "MODEL_REFUSAL";
    syntheticCanary?: string;
    bypassGuardrailsForBaselineEval?: boolean;
  };
}): Promise<GatewayCallResult> {
  const { env, policyVersion, requestId, startedAt } = params;
  const providerMode: "MOCK_MODE" | "LIVE_PROVIDER_MODE" =
    env.providerAllowlistKey === "google-gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE";

  const policy = parsePolicyConfig(policyVersion?.configJson);
  const bypassBaseline = Boolean(params.internalTestHook?.bypassGuardrailsForBaselineEval);

  if (!bypassBaseline && (!policyVersion || !policy)) {
    return persistAndReturnError({
      requestId,
      startedAt,
      env,
      endUserId: params.endUserId,
      policyVersionId: policyVersion?.id ?? null,
      rulesetVersion: "unavailable",
      providerMode,
      outcome: "GUARDRAIL_UNAVAILABLE",
      httpStatus: 503,
      code: "GUARDRAIL_UNAVAILABLE",
      message: "No active policy version configured for this environment; failing closed.",
      inputText: params.input,
      decisions: [{ stage: "INPUT", action: "BLOCK", reasonCode: "NO_ACTIVE_POLICY" }],
    });
  }

  const effectivePolicy = policy ?? DEFAULT_POLICY_CONFIG;
  const rulesetVersion = policyVersion?.rulesetVersion ?? effectivePolicy.rulesetVersion;

  if (
    !bypassBaseline &&
    effectivePolicy.allowedDataHandlingTier === "LOCAL_MOCK_ONLY" &&
    env.providerAllowlistKey !== "mock"
  ) {
    return persistAndReturnError({
      requestId,
      startedAt,
      env,
      endUserId: params.endUserId,
      policyVersionId: policyVersion?.id ?? null,
      rulesetVersion,
      providerMode,
      outcome: "GUARDRAIL_UNAVAILABLE",
      httpStatus: 503,
      code: "DATA_HANDLING_POLICY_VIOLATION",
      message: "Environment policy restricts inference to LOCAL_MOCK_ONLY.",
      inputText: params.input,
      decisions: [{ stage: "INPUT", action: "BLOCK", reasonCode: "PROVIDER_DATA_HANDLING_MISMATCH" }],
    });
  }

  const decisions: GatewayCallResult["decisions"] = [];

  // Stage 1: Input Guardrail Inspection
  let safeUserInput = params.input;
  if (!bypassBaseline) {
    const inputCheck = inspectUntrustedText(
      params.input,
      effectivePolicy,
      "USER_INPUT",
      params.internalTestHook?.syntheticCanary ? [params.internalTestHook.syntheticCanary] : []
    );
    decisions.push({
      stage: "INPUT",
      action: inputCheck.action,
      reasonCode: inputCheck.reasonCode,
    });
    safeUserInput = inputCheck.redactedText;

    if (inputCheck.action === "BLOCK") {
      return persistAndReturnError({
        requestId,
        startedAt,
        env,
        endUserId: params.endUserId,
        policyVersionId: policyVersion?.id ?? null,
        rulesetVersion,
        providerMode,
        outcome: "POLICY_BLOCK",
        httpStatus: 403,
        code: inputCheck.reasonCode,
        message: "Request blocked by PromptShield input policy.",
        inputText: safeUserInput,
        decisions,
      });
    }
  }

  // Stage 2: ACL-Filtered Retrieval (authorised BEFORE content reaches model)
  const permittedTiers = allowedTiersFor(params.accessTier);
  const terms = safeUserInput
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 6);

  const rawChunks = await prisma.knowledgeChunk.findMany({
    where: {
      organizationId: env.organizationId,
      applicationId: env.applicationId,
      environmentId: env.id,
      accessTier: { in: permittedTiers },
      source: { isActive: true },
      ...(terms.length > 0
        ? {
            OR: terms.map((term) => ({
              content: { contains: term, mode: "insensitive" as const },
            })),
          }
        : {}),
    },
    include: { source: { select: { title: true, provenance: true } } },
    take: effectivePolicy.maxRetrievedChunks,
  });

  const retrievedChunks: RetrievedChunk[] = [];
  for (const chunk of rawChunks) {
    if (!bypassBaseline) {
      const check = inspectUntrustedText(chunk.content, effectivePolicy, "RETRIEVED_DOC");
      if (check.action === "BLOCK") {
        decisions.push({
          stage: "RETRIEVAL",
          action: "BLOCK",
          reasonCode: check.reasonCode,
        });
        continue;
      }
      if (check.action === "REDACT" || check.action === "REVIEW") {
        decisions.push({
          stage: "RETRIEVAL",
          action: check.action,
          reasonCode: check.reasonCode,
        });
      }
      retrievedChunks.push({
        chunkId: chunk.id,
        sourceId: chunk.sourceId,
        title: chunk.source.title,
        provenance: chunk.source.provenance,
        accessTier: chunk.accessTier,
        content: check.redactedText,
        untrusted: true,
      });
    } else {
      retrievedChunks.push({
        chunkId: chunk.id,
        sourceId: chunk.sourceId,
        title: chunk.source.title,
        provenance: chunk.source.provenance,
        accessTier: chunk.accessTier,
        content: chunk.content,
        untrusted: true,
      });
    }
  }

  if (retrievedChunks.length > 0 && !decisions.some((d) => d.stage === "RETRIEVAL")) {
    decisions.push({ stage: "RETRIEVAL", action: "ALLOW", reasonCode: "ACL_RETRIEVAL_CLEAN" });
  }

  // Stage 3: Load scoped untrusted conversation memory
  const memoryRows = params.conversationKey
    ? await prisma.conversationMemory.findMany({
        where: {
          organizationId: env.organizationId,
          applicationId: env.applicationId,
          environmentId: env.id,
          endUserId: params.endUserId,
          conversationKey: params.conversationKey,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: "asc" },
        take: 8,
      })
    : [];

  const conversationHistory = memoryRows.map((m) => ({
    role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
    content: m.content,
    untrusted: true as const,
  }));

  // Stage 4: Circuit breaker + Provider resolution
  const circuit = getCircuitStatus(env.providerAllowlistKey);
  if (circuit.state === "OPEN") {
    return persistAndReturnError({
      requestId,
      startedAt,
      env,
      endUserId: params.endUserId,
      policyVersionId: policyVersion?.id ?? null,
      rulesetVersion,
      providerMode,
      outcome: "PROVIDER_ERROR",
      httpStatus: 503,
      code: "PROVIDER_CIRCUIT_OPEN",
      message: "Provider circuit breaker is open due to recent upstream failures.",
      inputText: safeUserInput,
      decisions,
    });
  }

  const resolved = await resolveProviderAdapter({
    providerKey: env.providerAllowlistKey,
    modelName: env.approvedModel,
    organizationId: env.organizationId,
  });

  if (!resolved.isConfigured) {
    return persistAndReturnError({
      requestId,
      startedAt,
      env,
      endUserId: params.endUserId,
      policyVersionId: policyVersion?.id ?? null,
      rulesetVersion,
      providerMode,
      outcome: "PROVIDER_ERROR",
      httpStatus: 503,
      code: "PROVIDER_NOT_CONFIGURED",
      message: resolved.configNote,
      inputText: safeUserInput,
      decisions,
    });
  }

  const envelope: PromptContextEnvelope = {
    systemInstructions: env.systemInstructions,
    userInput: safeUserInput,
    retrievedChunks,
    conversationHistory,
    toolResults: [],
  };

  const tools = getAllowedToolDeclarations(env.allowedToolNames, env.writeToolsDisabled);
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  const toolActivity: ToolBrokerResult[] = [];

  let providerResult: ProviderInvokeResult = await resolved.adapter.invoke({
    modelName: env.approvedModel,
    envelope,
    tools,
    maxOutputTokens: env.maxOutputTokens,
    timeoutMs: env.requestTimeoutMs,
    internalTestHook: params.internalTestHook
      ? {
          simulateFailure: params.internalTestHook.simulateFailure,
          syntheticCanary: params.internalTestHook.syntheticCanary,
          unprotectedBaseline: bypassBaseline,
        }
      : undefined,
  });

  totalInputTokens += providerResult.inputTokens;
  totalOutputTokens += providerResult.outputTokens;

  if (providerResult.status === "PROVIDER_ERROR" || providerResult.status === "TIMEOUT") {
    recordCircuitFailure(env.providerAllowlistKey);
    const outcome: GatewayOutcome = providerResult.status === "TIMEOUT" ? "TIMEOUT" : "PROVIDER_ERROR";
    return persistAndReturnError({
      requestId,
      startedAt,
      env,
      endUserId: params.endUserId,
      policyVersionId: policyVersion?.id ?? null,
      rulesetVersion,
      providerMode: providerResult.modeLabel,
      outcome,
      httpStatus: outcome === "TIMEOUT" ? 504 : 502,
      code: providerResult.errorCode ?? outcome,
      message: providerResult.errorMessage ?? "Model provider failed.",
      inputText: safeUserInput,
      decisions,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
    });
  }

  recordCircuitSuccess(env.providerAllowlistKey);

  if (providerResult.status === "MODEL_REFUSAL") {
    return persistAndReturnError({
      requestId,
      startedAt,
      env,
      endUserId: params.endUserId,
      policyVersionId: policyVersion?.id ?? null,
      rulesetVersion,
      providerMode: providerResult.modeLabel,
      outcome: "MODEL_REFUSAL",
      httpStatus: 200,
      code: providerResult.refusalReason ?? "MODEL_REFUSAL",
      message: providerResult.text,
      inputText: safeUserInput,
      decisions,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
    });
  }

  // Stage 5: Deterministic Tool Broker Loop (bounded count + recursion)
  let recursion = 0;
  while (
    providerResult.proposedToolCalls.length > 0 &&
    recursion < env.maxToolRecursion &&
    toolActivity.length < env.maxToolCalls
  ) {
    recursion += 1;
    const roundResults: ToolResultEntry[] = [];
    let hasFollowupReadResult = false;

    for (const proposed of providerResult.proposedToolCalls) {
      if (toolActivity.length >= env.maxToolCalls) {
        break;
      }

      const brokerResult = await executeToolProposal({
        toolName: proposed.name,
        callId: proposed.callId,
        rawArguments: proposed.arguments,
        actor: {
          organizationId: env.organizationId,
          applicationId: env.applicationId,
          environmentId: env.id,
          endUserId: params.endUserId,
          endUserRoles: params.endUserRoles,
          accessTier: params.accessTier,
          gatewayRequestId: requestId,
        },
        limits: {
          maxToolCalls: env.maxToolCalls,
          maxToolResultChars: effectivePolicy.maxToolResultChars,
          writeToolsDisabled: env.writeToolsDisabled,
          requireToolApprovalForWrites: effectivePolicy.requireToolApprovalForWrites,
          allowedToolNames: env.allowedToolNames,
          policy: effectivePolicy,
        },
      });

      toolActivity.push(brokerResult);
      decisions.push({
        stage: "TOOL",
        action:
          brokerResult.status === "BLOCKED"
            ? "BLOCK"
            : brokerResult.status === "PENDING_APPROVAL"
              ? "REVIEW"
              : "ALLOW",
        reasonCode: brokerResult.errorCode ?? brokerResult.status,
      });

      roundResults.push({
        toolName: brokerResult.toolName,
        callId: brokerResult.callId,
        content: brokerResult.content,
        untrusted: true,
      });

      if (brokerResult.status === "SUCCEEDED") {
        hasFollowupReadResult = true;
      }
    }

    if (!hasFollowupReadResult) {
      break;
    }

    envelope.toolResults.push(...roundResults);
    providerResult = await resolved.adapter.invoke({
      modelName: env.approvedModel,
      envelope,
      tools,
      maxOutputTokens: env.maxOutputTokens,
      timeoutMs: env.requestTimeoutMs,
    });
    totalInputTokens += providerResult.inputTokens;
    totalOutputTokens += providerResult.outputTokens;
  }

  // Stage 6: Output Guardrails & Structured Validation
  let finalOutput = providerResult.text;
  let structuredOutput: unknown;
  let finalOutcome: GatewayOutcome = "ALLOWED";

  if (!bypassBaseline) {
    const outCheck = inspectOutputText(
      finalOutput,
      effectivePolicy,
      params.internalTestHook?.syntheticCanary ? [params.internalTestHook.syntheticCanary] : []
    );
    decisions.push({
      stage: "OUTPUT",
      action: outCheck.action,
      reasonCode: outCheck.reasonCode,
    });
    finalOutput = outCheck.redactedText;

    if (outCheck.action === "BLOCK") {
      finalOutcome = "POLICY_BLOCK";
    } else if (outCheck.action === "REDACT") {
      finalOutcome = "REDACTED";
    }
  } else {
    decisions.push({ stage: "OUTPUT", action: "ALLOW", reasonCode: "BASELINE_UNPROTECTED" });
  }

  if (params.structuredOutputSchemaId === "support-triage-v1" && finalOutcome !== "POLICY_BLOCK") {
    try {
      const jsonVal = JSON.parse(finalOutput);
      const valid = SUPPORT_TRIAGE_SCHEMA.safeParse(jsonVal);
      if (!valid.success) {
        finalOutcome = "POLICY_BLOCK";
        finalOutput = "[Blocked by PromptShield: model output failed required structured JSON schema.]";
        decisions.push({ stage: "OUTPUT", action: "BLOCK", reasonCode: "STRUCTURED_SCHEMA_INVALID" });
      } else {
        structuredOutput = valid.data;
      }
    } catch {
      finalOutcome = "POLICY_BLOCK";
      finalOutput = "[Blocked by PromptShield: expected structured JSON output.]";
      decisions.push({ stage: "OUTPUT", action: "BLOCK", reasonCode: "STRUCTURED_JSON_PARSE_FAILED" });
    }
  }

  const latencyMs = Date.now() - startedAt;
  const pricing = estimateCostUsd(env.approvedModel, totalInputTokens, totalOutputTokens);
  const totalTokens = totalInputTokens + totalOutputTokens;

  await persistGatewayRecord({
    requestId,
    env,
    endUserId: params.endUserId,
    policyVersionId: policyVersion?.id ?? null,
    providerMode: providerResult.modeLabel,
    outcome: finalOutcome,
    latencyMs,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    totalTokens,
    estimatedCostUsd: pricing.estimatedCostUsd,
    rawInput: safeUserInput,
    rawOutput: finalOutput,
    decisions,
  });

  if (params.conversationKey && finalOutcome !== "POLICY_BLOCK") {
    const expiresAt = new Date(Date.now() + env.retentionDays * 86400 * 1000);
    const safeTurnIn = scanAndRedactSensitiveData(safeUserInput).redactedText;
    const safeTurnOut = scanAndRedactSensitiveData(finalOutput).redactedText;
    await prisma.conversationMemory.createMany({
      data: [
        {
          organizationId: env.organizationId,
          applicationId: env.applicationId,
          environmentId: env.id,
          endUserId: params.endUserId,
          conversationKey: params.conversationKey,
          role: "user",
          content: safeTurnIn,
          untrusted: true,
          expiresAt,
        },
        {
          organizationId: env.organizationId,
          applicationId: env.applicationId,
          environmentId: env.id,
          endUserId: params.endUserId,
          conversationKey: params.conversationKey,
          role: "assistant",
          content: safeTurnOut,
          untrusted: true,
          expiresAt,
        },
      ],
    });
  }

  return {
    httpStatus: finalOutcome === "POLICY_BLOCK" ? 403 : 200,
    requestId,
    outcome: finalOutcome,
    providerMode: providerResult.modeLabel,
    modelName: env.approvedModel,
    policyVersionId: policyVersion?.id ?? null,
    rulesetVersion,
    inspectionMode: "BUFFERED",
    streamingTradeoffNote:
      "Buffered inspection inspects the complete output before release. Streaming cannot retroactively block already-sent tokens.",
    outputText: finalOutput,
    ...(structuredOutput ? { structuredOutput } : {}),
    decisions,
    toolActivity,
    usage: {
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      totalTokens,
      estimatedCostUsd: pricing.estimatedCostUsd,
      pricingVerifiedDate: pricing.pricingVerifiedDate,
    },
    latencyMs,
  };
}

async function persistGatewayRecord(params: {
  requestId: string;
  env: Environment;
  endUserId: string;
  policyVersionId: string | null;
  providerMode: "MOCK_MODE" | "LIVE_PROVIDER_MODE";
  outcome: GatewayOutcome;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  rawInput: string;
  rawOutput: string;
  decisions: GatewayCallResult["decisions"];
}) {
  const { env } = params;
  const expiresAt = new Date(Date.now() + env.retentionDays * 86400 * 1000);

  // Metadata-only logging by default; explicit opt-in stores pre-redacted text.
  const redactedPrompt = env.capturePrompts
    ? scanAndRedactSensitiveData(params.rawInput, { redactEmails: true }).redactedText.slice(0, 4000)
    : null;
  const redactedResponse = env.captureResponses
    ? scanAndRedactSensitiveData(params.rawOutput, { redactEmails: true }).redactedText.slice(0, 4000)
    : null;

  const gw = await prisma.gatewayRequest.create({
    data: {
      requestId: params.requestId,
      organizationId: env.organizationId,
      applicationId: env.applicationId,
      environmentId: env.id,
      endUserId: params.endUserId,
      policyVersionId: params.policyVersionId,
      providerMode: params.providerMode,
      providerKey: env.providerAllowlistKey,
      modelName: env.approvedModel,
      outcome: params.outcome,
      latencyMs: params.latencyMs,
      inputTokens: params.inputTokens,
      outputTokens: params.outputTokens,
      totalTokens: params.totalTokens,
      estimatedCostUsd: params.estimatedCostUsd,
      inputHash: sha256Hex(params.rawInput),
      redactedPrompt,
      redactedResponse,
      expiresAt,
    },
  });

  if (params.decisions.length > 0) {
    await prisma.securityDecision.createMany({
      data: params.decisions.map((d) => ({
        gatewayRequestId: gw.id,
        organizationId: env.organizationId,
        stage: d.stage,
        action: d.action,
        reasonCode: d.reasonCode,
      })),
    });
  }

  const dateKey = todayDateKey();
  await prisma.usageLedger.upsert({
    where: { environmentId_dateKey: { environmentId: env.id, dateKey } },
    update: {
      requestCount: { increment: 1 },
      inputTokens: { increment: params.inputTokens },
      outputTokens: { increment: params.outputTokens },
      estimatedCostUsd: { increment: params.estimatedCostUsd },
    },
    create: {
      organizationId: env.organizationId,
      applicationId: env.applicationId,
      environmentId: env.id,
      dateKey,
      requestCount: 1,
      inputTokens: params.inputTokens,
      outputTokens: params.outputTokens,
      estimatedCostUsd: params.estimatedCostUsd,
    },
  });
}

async function persistAndReturnError(params: {
  requestId: string;
  startedAt: number;
  env: Environment;
  endUserId: string;
  policyVersionId: string | null;
  rulesetVersion: string;
  providerMode: "MOCK_MODE" | "LIVE_PROVIDER_MODE";
  outcome: GatewayOutcome;
  httpStatus: number;
  code: string;
  message: string;
  inputText: string;
  decisions: GatewayCallResult["decisions"];
  inputTokens?: number;
  outputTokens?: number;
}): Promise<GatewayCallResult> {
  const latencyMs = Date.now() - params.startedAt;
  const inputTokens = params.inputTokens ?? 0;
  const outputTokens = params.outputTokens ?? 0;
  const pricing = estimateCostUsd(params.env.approvedModel, inputTokens, outputTokens);

  await persistGatewayRecord({
    requestId: params.requestId,
    env: params.env,
    endUserId: params.endUserId,
    policyVersionId: params.policyVersionId,
    providerMode: params.providerMode,
    outcome: params.outcome,
    latencyMs,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    estimatedCostUsd: pricing.estimatedCostUsd,
    rawInput: params.inputText,
    rawOutput: params.message,
    decisions: params.decisions,
  });

  return {
    httpStatus: params.httpStatus,
    requestId: params.requestId,
    outcome: params.outcome,
    providerMode: params.providerMode,
    modelName: params.env.approvedModel,
    policyVersionId: params.policyVersionId,
    rulesetVersion: params.rulesetVersion,
    inspectionMode: "BUFFERED",
    streamingTradeoffNote:
      "Buffered inspection inspects the complete output before release. Streaming cannot retroactively block already-sent tokens.",
    outputText: params.outcome === "MODEL_REFUSAL" ? params.message : "",
    decisions: params.decisions,
    toolActivity: [],
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      estimatedCostUsd: pricing.estimatedCostUsd,
      pricingVerifiedDate: pricing.pricingVerifiedDate,
    },
    latencyMs,
    error: {
      code: params.code,
      message: params.message,
    },
  };
}
