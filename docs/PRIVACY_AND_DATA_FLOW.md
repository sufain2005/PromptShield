# Privacy & External Provider Data Flow

## Logging Modes
1. **Metadata-Only Default (`capturePrompts = false`, `captureResponses = false`):**
   - Stores `requestId`, `inputHash` (SHA-256), token counts, latency, estimated cost, `outcome`, and `SecurityDecision` reason codes.
   - Raw prompt text and model responses are **not** stored in `GatewayRequest`.
2. **Opt-In Redacted Capture (`capturePrompts = true` / `captureResponses = true`):**
   - Runs `scanAndRedactSensitiveData` (emails, API keys, JWTs, private keys, card numbers, synthetic canaries) **before** persisting `redactedPrompt` / `redactedResponse`.
   - Enforces `retentionDays` expiry and manual deletion on `/requests`.

## Data Sent to External Model Providers (When Live Provider Mode Is Enabled)
- **In `MOCK_MODE`:** Zero data leaves your local host/network.
- **In `LIVE_PROVIDER_MODE` (`google-gemini`):** Only after passing input guardrails and ACL retrieval filters, the separated context envelope (`system_instruction`, redacted `userInput`, authorised `retrievedChunks`, scoped `conversationHistory`, and bounded `toolResults`) is transmitted over HTTPS to Google's Gemini API (`generativelanguage.googleapis.com`) with `store: false`.
- **Disabled by Default:** Live Gemini calls and Sentinel Desk exports remain disabled until explicitly configured.
