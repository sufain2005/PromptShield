# PromptShield Operating Guide

## Local Development Setup
1. Copy `.env.example` to `.env` and set `DATABASE_URL` pointing to PostgreSQL.
2. Install packages and generate Prisma client:
   ```bash
   npm install
   npx prisma generate
   ```
3. Run migrations and seed synthetic data (`BusYaavaga Labs`, `Acme Transit`, demo accounts, policies, and 9-category + held-out datasets):
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
4. Start the web console & gateway API:
   ```bash
   npm run dev
   ```
5. Start the separate durable evaluation worker in another terminal:
   ```bash
   npm run worker
   ```

## Enabling Live Gemini Provider (`@google/genai`)
1. Keep `PROMPTSHIELD_DEFAULT_PROVIDER_MODE="mock"` for local testing.
2. To test live Gemini (`gemini-4-hydrogen`, `gemini-4-argon`, `gemini-3.5-flash-lite`), set `GEMINI_API_KEY` in `.env` (or store an encrypted `ProviderCredential` in Applications) and switch an environment's `providerAllowlistKey` to `google-gemini`.
3. Every UI surface and response labels `Mock Mode`, `Synthetic Content`, or `Live Provider Mode` explicitly.

## Emergency Controls
- **Emergency Write-Tool Kill Switch:** Toggle immediately in `/policies` (`Write Tools Disabled`) to halt all `ticket_propose_update` executions across an environment.
- **Policy Rollback:** On `/policies`, click `Rollback Here` on a previously approved version to restore it and log the transition in `AuditLog`.
