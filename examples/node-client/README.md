# Node.js Trusted Backend Client Example

This example shows how a trusted backend (such as the BusYaavaga Node.js API) calls PromptShield on behalf of an authenticated Flutter or web user.

## Key Security Rules
1. **Never embed `PROMPTSHIELD_API_KEY` or `PROMPTSHIELD_DELEGATION_SECRET` in Flutter or browser code.**
2. Authenticate the user in your application backend first.
3. Mint a short-lived `X-PromptShield-User-Token` delegation assertion (`ttlSeconds <= 300`) bound to the verified user `sub`, `orgId`, `envId`, and `accessTier`.
4. Send only user-turn fields (`input`, optional `conversationKey`, optional `metadata`)—never attempt to pass `systemInstruction`, `model`, or raw `userId`/`role` fields.
