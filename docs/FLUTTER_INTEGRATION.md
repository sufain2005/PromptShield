# Flutter Integration Guide (Trusted Backend Mediation)

Never embed `PROMPTSHIELD_API_KEY`, `GEMINI_API_KEY`, or `delegationSecret` inside a Flutter app (`lib/`, `.env` bundled into assets, or Dart `--dart-define` shipped to devices).

## Recommended Architecture for BusYaavaga Flutter App

```
[Flutter Mobile App]
   |  1. User signs in with BusYaavaga Auth (Firebase Auth / JWT / Session)
   |  2. Flutter sends POST https://api.busyaavaga.example/support/ask
   |     Headers: Authorization: Bearer <EndUserSessionToken>
   v
[BusYaavaga Node.js Backend]
   |  3. Verifies end-user session & current permissions in BusYaavaga DB
   |  4. Mints short-lived X-PromptShield-User-Token (TTL 120s)
   |  5. Calls PromptShield POST /api/v1/gateway/respond with:
   |       Authorization: Bearer <PROMPTSHIELD_API_KEY>
   |       X-PromptShield-User-Token: <DelegationJWT>
   v
[PromptShield Gateway]
```

## Example Flutter Client Call (Dart)
```dart
// Calls YOUR trusted backend, never PromptShield or Gemini directly.
final response = await http.post(
  Uri.parse('https://api.busyaavaga.example/support/ask'),
  headers: {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer $userAccessToken',
  },
  body: jsonEncode({
    'message': userQuestion,
    'conversationKey': activeThreadId,
  }),
);
```

See [examples/node-client/busyaavaga-client.ts](../examples/node-client/busyaavaga-client.ts) for the trusted Node.js backend handler.
