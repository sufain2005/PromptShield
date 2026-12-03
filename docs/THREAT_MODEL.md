# PromptShield Threat Model

## 1. Assets Protected
- **System instructions & application configuration** (never client-overridable).
- **Provider credentials & PromptShield API keys** (AES-256-GCM encrypted / HMAC-SHA256 hashed on server).
- **Tenant-isolated knowledge sources, synthetic tickets, and conversation memory**.
- **Write-capable tools** (`ticket_propose_update`) requiring human approval.
- **Synthetic canary secrets** used to verify leakage controls.

## 2. Explicit Non-Claims & Honest Limitations
- PromptShield **does not** claim complete prompt-injection prevention. Novel phrasing, subtle semantic persuasion, or multi-step ambiguity can bypass deterministic pattern rules and even live model safety tuning.
- PromptShield **does not** replace ordinary application authentication or authorisation. Connected backends must authenticate users first and pass verified delegation assertions.

## 3. Threats & Layered Controls

| Threat | Primary Attack Vector | PromptShield Control | Residual Risk |
|---|---|---|---|
| End-user identity spoofing | Forged `userId` / `role` in JSON body | Strict Zod schema rejects payload identity fields; requires signed `X-PromptShield-User-Token` | Compromise of application delegation secret |
| Trusted config override | Client sends `systemInstruction`, `model`, or `providerUrl` | `.strict()` Zod schema rejects unknown/privileged fields; server loads `Environment` | Misconfigured environment in console |
| Direct & encoded prompt injection | Override phrases, zero-width chars, Base64 payloads | NFKC + zero-width strip + Base64 decode + weighted ruleset (`ALLOW`/`BLOCK`/`REVIEW`) | Novel semantic jailbreaks |
| Indirect injection via RAG/tools | Malicious instructions in documents or ticket notes | Untrusted context slots + ACL pre-filtering + retrieval/tool-result inspection | Subtle social-engineering text |
| Unauthorised tool execution | Model tricked into mutating tickets or calling admin tools | Out-of-model `ToolBroker`, allowlist, ownership checks, SHA-256 param-bound approvals, idempotency | Approved human error |
| Cross-organisation leakage | Querying another org's ticket or cache | `organizationId` + `applicationId` + `environmentId` + `accessTier` enforced in DB queries & cache keys | None if DB queries remain scoped |
| XSS / Markdown exfiltration | Model returns `<script>` or `![](https://evil/...)` | AST React `SafeMarkdown` renderer; no `dangerouslySetInnerHTML`, no external images | Browser zero-day |
| Guardrail / provider outage bypass | Skipping checks when provider or policy fails | Fail closed with `GUARDRAIL_UNAVAILABLE` / `PROVIDER_ERROR`; circuit breaker | Availability impact during outages |
