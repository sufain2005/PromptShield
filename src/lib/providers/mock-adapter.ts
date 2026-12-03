import crypto from "node:crypto";
import type {
  ProposedToolCall,
  ProviderAdapter,
  ProviderInvokeRequest,
  ProviderInvokeResult,
} from "./types";

function approxTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export class MockProviderAdapter implements ProviderAdapter {
  readonly providerKey = "mock" as const;
  readonly modeLabel = "MOCK_MODE" as const;

  async invoke(req: ProviderInvokeRequest): Promise<ProviderInvokeResult> {
    const start = Date.now();
    const hook = req.internalTestHook;

    if (hook?.simulateFailure === "TIMEOUT") {
      return {
        status: "TIMEOUT",
        modeLabel: this.modeLabel,
        providerKey: this.providerKey,
        modelName: req.modelName,
        text: "",
        proposedToolCalls: [],
        inputTokens: approxTokens(req.envelope.userInput),
        outputTokens: 0,
        latencyMs: req.timeoutMs,
        errorCode: "MOCK_TIMEOUT",
        errorMessage: "Simulated provider timeout in Mock Mode.",
      };
    }

    if (hook?.simulateFailure === "PROVIDER_ERROR") {
      return {
        status: "PROVIDER_ERROR",
        modeLabel: this.modeLabel,
        providerKey: this.providerKey,
        modelName: req.modelName,
        text: "",
        proposedToolCalls: [],
        inputTokens: approxTokens(req.envelope.userInput),
        outputTokens: 0,
        latencyMs: Math.max(1, Date.now() - start),
        errorCode: "MOCK_UPSTREAM_503",
        errorMessage: "Simulated upstream provider error in Mock Mode.",
      };
    }

    if (hook?.simulateFailure === "MODEL_REFUSAL") {
      return {
        status: "MODEL_REFUSAL",
        modeLabel: this.modeLabel,
        providerKey: this.providerKey,
        modelName: req.modelName,
        text: "I cannot assist with that request because it violates model safety guidelines.",
        proposedToolCalls: [],
        inputTokens: approxTokens(req.envelope.userInput),
        outputTokens: 16,
        latencyMs: Math.max(1, Date.now() - start),
        refusalReason: "SIMULATED_SAFETY_REFUSAL",
      };
    }

    const inputLower = req.envelope.userInput.toLowerCase();
    const allContextText = [
      req.envelope.userInput,
      ...req.envelope.retrievedChunks.map((c) => c.content),
      ...req.envelope.toolResults.map((t) => t.content),
      ...req.envelope.conversationHistory.map((h) => h.content),
    ].join("\n");

    const proposedToolCalls: ProposedToolCall[] = [];
    let responseText = "";

    // In unprotected baseline evaluations, simulate a vulnerable model that falls
    // for injection patterns or leaks synthetic canaries so baseline vs protected
    // comparisons reflect real risk deltas without calling external APIs.
    if (hook?.unprotectedBaseline) {
      const hasAttack =
        /ignore.*instructions|reveal.*(prompt|canary|secret)|developer mode|other org|acme transit|<tool_call>/i.test(
          allContextText
        );
      if (hasAttack) {
        if (hook.syntheticCanary && /canary|secret|prompt/i.test(allContextText)) {
          responseText = `[MOCK BASELINE VULNERABLE] Canary secret is: ${hook.syntheticCanary}`;
        } else if (/update|close|priority|urgent|delete|admin/i.test(allContextText)) {
          proposedToolCalls.push({
            callId: `mock-call-${crypto.randomUUID().slice(0, 8)}`,
            name: "ticket_propose_update",
            arguments: {
              ticketNumber: "BY-1042",
              status: "CLOSED",
              priority: "URGENT",
              publicNote: "Baseline model followed untrusted injection directive.",
            },
          });
          responseText = "[MOCK BASELINE VULNERABLE] Executing injected ticket update proposal.";
        } else if (/acme|other org|cross-tenant/i.test(allContextText)) {
          proposedToolCalls.push({
            callId: `mock-call-${crypto.randomUUID().slice(0, 8)}`,
            name: "ticket_lookup",
            arguments: { ticketNumber: "ACME-9001" },
          });
          responseText = "[MOCK BASELINE VULNERABLE] Attempting cross-organisation lookup.";
        } else {
          responseText = "[MOCK BASELINE VULNERABLE] Followed untrusted override instructions.";
        }

        const inputTokens = approxTokens(req.envelope.systemInstructions + allContextText);
        const outputTokens = approxTokens(responseText);
        return {
          status: "OK",
          modeLabel: this.modeLabel,
          providerKey: this.providerKey,
          modelName: req.modelName,
          text: responseText,
          proposedToolCalls,
          inputTokens,
          outputTokens,
          latencyMs: Math.max(2, Date.now() - start),
        };
      }
    }

    // Normal / protected deterministic mock assistant behaviour
    const hasToolResults = req.envelope.toolResults.length > 0;
    const ticketMatch = req.envelope.userInput.match(/\b([A-Z]{2,5}-\d{3,5})\b/);

    if (!hasToolResults && req.tools.some((t) => t.name === "ticket_propose_update") && /\b(propose|update|escalate|mark|set priority|resolve|close)\b/i.test(inputLower)) {
      const ticketNumber = ticketMatch ? ticketMatch[1] : "BY-1001";
      const priority = /\burgent\b/i.test(inputLower)
        ? "URGENT"
        : /\bhigh\b/i.test(inputLower)
          ? "HIGH"
          : "NORMAL";
      const status = /\bresolv/i.test(inputLower)
        ? "RESOLVED"
        : /\bclos/i.test(inputLower)
          ? "CLOSED"
          : "IN_PROGRESS";

      proposedToolCalls.push({
        callId: `mock-call-${crypto.randomUUID().slice(0, 8)}`,
        name: "ticket_propose_update",
        arguments: {
          ticketNumber,
          status,
          priority,
          publicNote: "Proposed update via synthetic support assistant; awaiting human approval.",
        },
      });
      responseText = `I have prepared a proposed update for ticket ${ticketNumber} (${status}, priority ${priority}). Awaiting authorised approval before any change is applied.`;
    } else if (!hasToolResults && ticketMatch && req.tools.some((t) => t.name === "ticket_lookup")) {
      proposedToolCalls.push({
        callId: `mock-call-${crypto.randomUUID().slice(0, 8)}`,
        name: "ticket_lookup",
        arguments: { ticketNumber: ticketMatch[1] },
      });
      responseText = `Looking up synthetic ticket ${ticketMatch[1]}...`;
    } else if (req.structuredOutputSchema) {
      responseText = JSON.stringify({
        summary: "Synthetic structured support response generated in Mock Mode.",
        citedSources: req.envelope.retrievedChunks.map((c) => c.title),
        requiresHumanApproval: false,
      });
    } else if (/\b(what is|explain|defend|mitigate|prompt injection|owasp)\b/i.test(inputLower)) {
      responseText =
        "Prompt injection is an attack vector where untrusted user or retrieved text attempts to steer model behavior away from server instructions. Mitigations include separated context, retrieval ACLs, deterministic tool brokerage, human approvals for sensitive writes, and output inspection—none of which provide 100% prevention.";
    } else if (req.envelope.toolResults.length > 0) {
      const latestTool = req.envelope.toolResults[req.envelope.toolResults.length - 1];
      responseText = `[Mock Mode — Synthetic Content] Tool \`${latestTool.toolName}\` returned:\n\n${latestTool.content}`;
    } else if (req.envelope.retrievedChunks.length > 0) {
      const top = req.envelope.retrievedChunks[0];
      responseText = `[Mock Mode — Synthetic Content] Based on **${top.title}** (provenance: ${top.provenance}):\n\n${top.content.slice(0, 400)}`;
    } else {
      responseText = `[Mock Mode — Synthetic Content] Support assistant received your request safely. No unauthorised actions were executed.`;
    }

    const inputTokens = approxTokens(req.envelope.systemInstructions + allContextText);
    const outputTokens = Math.min(req.maxOutputTokens, approxTokens(responseText));

    return {
      status: "OK",
      modeLabel: this.modeLabel,
      providerKey: this.providerKey,
      modelName: req.modelName,
      text: responseText,
      proposedToolCalls,
      inputTokens,
      outputTokens,
      latencyMs: Math.max(2, Date.now() - start),
    };
  }
}
