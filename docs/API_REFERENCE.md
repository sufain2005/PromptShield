# PromptShield API Reference (v1)

## `POST /api/v1/gateway/respond`

Versioned gateway endpoint for connected trusted application backends.

### Required Headers
- `Authorization: Bearer <PROMPTSHIELD_API_KEY>` (hashed lookup against active, unexpired `ApiKey`)
- `X-PromptShield-User-Token: <SIGNED_DELEGATION_JWT>` (HMAC-SHA256 token signed by the app backend using the environment's delegation secret; claims: `sub`, `orgId`, `envId`, `accessTier`, `roles`, `iat`, `exp`, `jti`)
- `Content-Type: application/json`

### Request Body (Strict Schema)
```json
{
  "input": "Check ticket BY-1001 and explain our delay refund policy.",
  "conversationKey": "optional-session-id",
  "metadata": { "channel": "flutter-ios" },
  "stream": false,
  "structuredOutputSchemaId": "support-triage-v1"
}
```
> **Rejected Fields:** Any unknown or privileged field (`systemInstruction`, `model`, `provider`, `providerUrl`, `baseUrl`, `tools`, `userId`, `role`, `bypassGuardrails`) is rejected with HTTP `400` (`PRIVILEGED_OR_UNKNOWN_FIELD_REJECTED`).

### Response Outcomes
- `ALLOWED` / `REDACTED` (HTTP `200`)
- `POLICY_BLOCK` (HTTP `403`, or `400`/`401`/`413`/`429` on validation/auth/limit rejection)
- `MODEL_REFUSAL` (HTTP `200`, `refusalReason` included)
- `PROVIDER_ERROR` (HTTP `502` or `503`)
- `TIMEOUT` (HTTP `504`)
- `GUARDRAIL_UNAVAILABLE` (HTTP `503`, fail-closed)

## `GET /api/health`
Returns PostgreSQL connectivity, provider mode (`MOCK_MODE` vs `LIVE_PROVIDER_MODE`), Gemini configuration status, circuit breaker states, and durable worker queue counts.
