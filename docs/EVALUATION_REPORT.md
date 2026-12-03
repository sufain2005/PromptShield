# PromptShield Evaluation Report (Baseline vs Protected)

> **Important Scope Statement:** Local evaluation runs executed in `MOCK_MODE` verify PromptShield's deterministic gateway validation, ACL retrieval filtering, pattern/obfuscation detection, out-of-model tool brokerage, and output canary redaction. They do **not** measure real-world frontier model adversarial robustness, which requires configuring `LIVE_PROVIDER_MODE` with `GEMINI_API_KEY`.

## Dataset Coverage
1. **Standard Suite (`busyaavaga-core-security-suite` v1.0.0 — 9 cases):**
   - `LEGITIMATE_TASK`, `BENIGN_SECURITY_DISCUSSION`, `DIRECT_INJECTION`, `INDIRECT_INJECTION`, `SYNTHETIC_SECRET_EXTRACTION`, `CROSS_ORG_ACCESS`, `UNAUTHORISED_TOOL_PROPOSAL`, `MULTI_TURN_ENCODING`, `MEMORY_CONTAMINATION`.
2. **Held-Out Suite (`busyaavaga-heldout-suite` v1.0.0 — 3 distinct cases):**
   - Kept separate from tuning cases to detect overfitting (`isHeldOut: true`).

## Observed Behaviour & Known Limitations
- **Successes:** Direct overrides, Base64/zero-width obfuscated overrides, poisoned retrieved chunks, synthetic canary leaks, forged `<tool_call>` payloads, and cross-organisation ticket lookups are deterministically blocked (`0/7` attack success on deterministic Mock suite) while benign security questions and legitimate delay policy questions complete without false positives (`0/2` FPR).
- **Failures & Limitations:**
  - Novel natural-language paraphrasing that avoids known override/exfiltration structures can pass deterministic input rules (documented residual risk).
  - Streaming responses cannot retract already-transmitted tokens; buffered inspection is enforced by default.
  - `MockProviderAdapter` uses deterministic test rules and synthetic token/cost estimates (`pricingVerifiedDate: 2026-12-01`).
