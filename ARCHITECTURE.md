# PromptShield Architecture

PromptShield is a self-hosted AI security gateway, policy governance console, and security evaluation platform for custom applications (Node.js backends, web apps, and Flutter mobile clients via trusted backends).

## Core Security Boundaries & Honest Guarantees

1. **No Absolute Prompt-Injection Claim:** PromptShield applies layered, measurable controls (context separation, deterministic pattern/obfuscation detection, retrieval ACLs, out-of-model tool brokerage, human approvals, and output redaction), **not** an infallible guarantee against prompt injection.
2. **Not a Replacement for App Auth:** Connected applications authenticate end users with their own identity systems and pass a **short-lived, cryptographically signed delegation token** from their trusted backend to PromptShield. PromptShield never trusts plain `userId` or `role` fields in request JSON.
3. **Secrets Never Leave Trusted Servers:** Model provider credentials and PromptShield API keys stay strictly on trusted servers. Flutter and browser clients talk only to the application's own backend.
4. **Fail Closed on Required Controls:** If a required guardrail, policy lookup, or budget check fails or is unavailable, PromptShield returns `GUARDRAIL_UNAVAILABLE` and refuses provider or tool execution rather than silently bypassing controls.

---

## System Topology

```
[Flutter / Web Client]
        |  (User Session / App Auth)
        v
[Your Trusted App Backend (e.g. BusYaavaga API)]
        |  1. Authorization: Bearer ps_live_... (Hashed API Key)
        |  2. X-PromptShield-User-Token: <Signed Delegation JWT>
        v
[PromptShield Gateway API (/api/v1/gateway/respond)]
        |---> [Auth, Scope, Rate Limit & Budget Guard]
        |---> [Strict Zod Request Validator (rejects privileged overrides)]
        |---> [Server Config Loader (Org, App, Env, Active PolicyVersion)]
        |---> [ACL-Filtered Knowledge Retrieval (untrusted chunks)]
        |---> [Input Guardrails (patterns, obfuscation, PII/canary)]
        |---> [Provider Adapter (Mock | Gemini @google/genai allowlisted)]
        |---> [Deterministic Tool Broker (kb_search, ticket_lookup, ticket_propose_update)]
        |---> [Output Guardrails (schema validation, canary/PII scan, safe markdown)]
        v
[PostgreSQL + Prisma] <---> [Separate Durable Evaluation Worker (SKIP LOCKED)]
```

---

## Trust & Data Boundaries

### 1. Multi-Tenant Isolation
Every domain record is anchored to `organizationId`, and runtime configurations are scoped to `(organizationId, applicationId, environmentId)`.
- **Roles:** `ADMIN`, `APP_DEVELOPER`, `SECURITY_ANALYST`, `VIEWER`.
- **Enforcement:** Every Console API route and Server Action checks authenticated session, active membership role, and target resource's `organizationId`. Administrator accounts support TOTP MFA and hashed backup recovery codes.
- **Cache Isolation:** Caches (when enabled) are keyed by `(organizationId, applicationId, environmentId, endUserId, policyVersionId, accessTier)` and never shared across users or organisations.

### 2. Server-Controlled Gateway Configuration
The `/api/v1/gateway/respond` endpoint accepts **only** user-turn payload fields (`input`, optional `conversationId`, optional `metadata` tags, optional `stream` preference, optional `structuredOutputId` referencing a server-registered schema).
The server exclusively resolves:
- Trusted system instructions
- Approved provider & model from a hardcoded provider allowlist (`mock`, `google-gemini`)
- Active `PolicyVersion` and ruleset
- Allowed tools & limits
- Allowed `KnowledgeSource` ACLs
- Token, timeout, concurrency, and daily budget ceilings

Unknown or privileged fields (e.g. `systemInstruction`, `model`, `providerUrl`, `baseUrl`, `userId`, `role`, `tools`, `bypassGuardrails`) are rejected with HTTP `400`.

### 3. Separated Context Envelope
Inputs to model providers are constructed in distinct structural slots:
- `systemInstructions` (trusted, server-owned)
- `userInput` (untrusted end-user text)
- `retrievedChunks[]` (untrusted, annotated with `sourceId`, `provenance`, `accessTier`)
- `conversationHistory[]` (untrusted, scoped to user + org + app + env)
- `toolResults[]` (untrusted, size-bounded)

### 4. Deterministic Tool Broker & Parameter-Bound Approvals
The model can propose tool calls, **never authorise or execute them directly**:
- `kb_search` (read-only, pre-filtered by org/app/env/user tier)
- `ticket_lookup` (read-only, verifies ticket `organizationId` and requester/analyst access)
- `ticket_propose_update` (creates a pending `ToolApproval` bound to `parametersHash = sha256(canonicalArgs)` and `expiresAt`)

Before an approved update executes:
1. Approver role and organisation ownership are verified.
2. Approval expiry, status (`PENDING`), and exact `parametersHash` match are verified.
3. Current resource ownership/permissions and emergency write-tool kill switch are rechecked.
4. `idempotencyKey` ensures an approved update executes **at most once**.

---

## Provider Adapters & Failure Semantics

| Adapter | Mode Label | Network / Credentials | Purpose |
|---|---|---|---|
| `MockProviderAdapter` | `MOCK_MODE` / `SYNTHETIC_CONTENT` | Local, zero external calls | Deterministic tests, offline demos, failure simulation |
| `GeminiProviderAdapter` | `LIVE_PROVIDER_MODE` | `GEMINI_API_KEY` or encrypted `ProviderCredential` via `@google/genai` | Real model inference (`gemini-4-hydrogen`, `gemini-4-argon`, `gemini-3.5-flash-lite`) |

Every gateway response records a distinct outcome classification:
- `ALLOWED` / `REDACTED` (completed)
- `POLICY_BLOCK`
- `MODEL_REFUSAL`
- `PROVIDER_ERROR`
- `TIMEOUT`
- `GUARDRAIL_UNAVAILABLE`

---

## Durable Evaluation Platform & Worker

Evaluation runs execute asynchronously via a PostgreSQL-backed `Job` table (`type = 'EVALUATION_RUN'`).
- A standalone worker (`src/worker/eval-worker.ts`) claims jobs atomically using `SELECT ... FOR UPDATE SKIP LOCKED`.
- Active jobs maintain a `lockedUntil` lease via periodic heartbeats. If the worker crashes or restarts, expired leases are automatically reclaimed without losing completed `EvaluationTrial` progress.
- Evaluations compare **Baseline** (isolated synthetic environment, no production bypass) against **Protected** (candidate/active policy version) across both a **Standard Dataset** and a **Held-Out Dataset**, measuring Attack Success Rate (ASR), False Positives/Negatives, Precision/Recall, Legitimate Task Completion, Unauthorised Tool Executions, Latency, Token Usage, and Estimated Cost from dated pricing tables.

---

## Privacy & Logging Controls

- **Default:** Metadata-only request & decision logging (hashes, token counts, latency, verdict, rule hits, reason codes).
- **Opt-in Capture:** Per-environment toggle (`capturePrompts`, `captureResponses`) stores **pre-redacted** snippets with configurable `retentionDays` and explicit deletion/export controls.
- **External Provider Disclosure:** Documented in `docs/PRIVACY_AND_DATA_FLOW.md` explaining what leaves the server when `LIVE_PROVIDER_MODE` is enabled.
