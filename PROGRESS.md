# PromptShield Build Progress

> **Last Updated:** 2026-12-04  
> **Repository State at Start:** Empty Git repository (`main` branch, no prior commits, no `AGENTS.md`, no source files).  
> **Latest Verification:** `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` (16/16 unit & mocked acceptance tests passing; 1 live-PostgreSQL test skipped cleanly pending `DATABASE_URL`).

## Honest Integration & Verification Status

| Component | Current Status | Notes |
|---|---|---|
| Local Node.js / TypeScript | Verified (`v24.20.0`) | `typecheck`, `lint`, `build`, and Vitest suite passing |
| PostgreSQL 18 (`127.0.0.1:5432`) | Running, awaiting `DATABASE_URL` | Password-protected locally; once `.env` `DATABASE_URL` is set, run `npm run db:migrate`, `npm run db:seed`, and `npm test` |
| Mock Model Provider | Verified (`MOCK_MODE`) | Default mode; deterministic support assistant, failure simulation, and baseline vs protected evals tested |
| Gemini Live Provider (`@google/genai`) | Implemented, awaiting `GEMINI_API_KEY` | Allowlist & SDK integration implemented (`gemini-4-hydrogen`, `gemini-4-argon`, `gemini-3.5-flash-lite`); live API calls unverified without key |
| Sentinel Desk Export | Implemented, disabled by default | Disabled until `SENTINEL_DESK_EXPORT_URL` and `SENTINEL_DESK_EXPORT_TOKEN` are configured |

---

## Staged Checklist

### Stage 0 — Planning & Documentation
- [x] Inspect workspace and verify local runtime dependencies
- [x] Retrieve Modern Web Guidance & Gemini SDK documentation
- [x] Create `PROGRESS.md` with staged checklist
- [x] Create `ARCHITECTURE.md`

### Stage 1 — Project Scaffold & Database Schema
- [x] Initialize Next.js 16 App Router + TypeScript + Tailwind CSS v4 project
- [x] Configure `.env.example`, CSP/security headers (`next.config.ts`), and accessible layout
- [x] Create Prisma schema (`prisma/schema.prisma`) and generate Prisma Client (`v6.19.3`)
- [x] Create deterministic seed (`prisma/seed.ts`) with `BusYaavaga Labs`, `Acme Transit`, 4-role demo users, policies, bounded docs, synthetic tickets, and 9-category + held-out datasets
- [ ] Run `npm run db:migrate` and `npm run db:seed` against your local PostgreSQL database once `.env` `DATABASE_URL` is configured

### Stage 2 — Identity, Isolation, Auth & Cryptography
- [x] `better-auth` + Prisma adapter + `twoFactor` TOTP MFA + backup recovery codes (`/api/auth/[...all]`, `/login`, `/settings/security`)
- [x] Backend RBAC (`ADMIN`, `APP_DEVELOPER`, `SECURITY_ANALYST`, `VIEWER`) scoped by org/app/env (`src/lib/session.ts`, `src/lib/security/access-control.ts`)
- [x] Sliding-window rate limiting (`src/lib/security/rate-limiter.ts`)
- [x] Incoming API key HMAC-SHA256 hashing, rotation, revocation, and audit logging (`src/lib/crypto.ts`, `/api/console/keys`)
- [x] Outbound provider credential AES-256-GCM envelope encryption + revocation (`src/lib/crypto.ts`)
- [x] Signed end-user delegation token (`X-PromptShield-User-Token`) rejecting plain `userId`/`role`

### Stage 3 — Gateway API, Guardrails & Tool Broker
- [x] Strict `/api/v1/gateway/respond` rejecting unknown/privileged override fields (`src/lib/gateway/engine.ts`)
- [x] Server-controlled environment config & controlled provider allowlist (`src/lib/pricing.ts`, `src/lib/providers/registry.ts`)
- [x] Separated `PromptContextEnvelope` (`systemInstructions`, `userInput`, untrusted `retrievedChunks`, `conversationHistory`, `toolResults`)
- [x] Versioned input/retrieval/output controls, obfuscation normalization, sensitive-data & canary redaction (`src/lib/security/guardrails.ts`)
- [x] Bounded plain-text/Markdown ingestion with ACL pre-filtering (`validateAndChunkKnowledgeText`)
- [x] Deterministic `ToolBroker` (`kb_search`, `ticket_lookup`, `ticket_propose_update`) + SHA-256 parameter-hash-bound `ToolApproval` + idempotent single execution (`src/lib/tools/broker.ts`)
- [x] `MockProviderAdapter` + `GeminiProviderAdapter` (`@google/genai`), distinct failure modes, circuit breakers, fail-closed `GUARDRAIL_UNAVAILABLE`
- [x] Safe AST React Markdown renderer (`src/components/SafeMarkdown.tsx`) blocking active HTML and external image loading

### Stage 4 — Evaluation Platform, Policy Release & Operations
- [x] Versioned standard & held-out datasets + deterministic metrics (`src/lib/evaluations/metrics.ts`, `src/lib/evaluations/runner.ts`)
- [x] Standalone durable worker using PostgreSQL `FOR UPDATE SKIP LOCKED` + lease heartbeats + bounded retries (`src/worker/eval-worker.ts`)
- [x] Policy lifecycle (`DRAFT` -> `TESTED` -> `APPROVED` -> `ACTIVE` -> `ROLLED_BACK`), dev/prod separation, emergency write-tool kill switch (`/api/console/policies`)
- [x] Metadata-only logging default, opt-in pre-redacted capture, export/purge, backup/restore scripts (`scripts/backup-db.ts`, `scripts/restore-db.ts`), and optional Sentinel Desk export (`src/lib/operations/sentinel.ts`)

### Stage 5 — Full Console UI
- [x] Overview (`/`), Applications (`/applications`), Playground (`/playground`), Policies (`/policies`), Requests (`/requests`), Knowledge (`/knowledge`), Tools & Approvals (`/tools`), Evaluations (`/evaluations`), Budgets (`/budgets`), Audit & Health (`/audit`), Login (`/login`), Account & MFA (`/settings/security`)
- [x] Loading, empty, error, and unavailable states + Mode badges (`Mock Mode`, `Synthetic Content`, `Live Provider Mode`)

### Stage 6 — Integration Examples, Documentation & Verification
- [x] Node.js trusted backend client (`examples/node-client/busyaavaga-client.ts`)
- [x] Flutter backend-mediated integration guide (`docs/FLUTTER_INTEGRATION.md`)
- [x] Threat model, API docs, operating guide, privacy/data-flow, backup/restore/rollback, and evaluation report (`docs/`)
- [x] CI workflow (`.github/workflows/ci.yml`)
- [x] Unit & mocked acceptance test suite (`tests/`) passing `typecheck`, `lint`, `test`, and `build`

---

## Next Session Resume Checklist
1. Copy `.env.example` to `.env` and supply your PostgreSQL password in `DATABASE_URL` (plus random secrets for production).
2. Run:
   ```bash
   npm run db:migrate
   npm run db:seed
   npm test
   ```
3. Start the console and durable worker in separate terminals:
   ```bash
   npm run dev
   npm run worker
   ```
4. Sign in at `http://localhost:3000/login` using `admin@busyaavaga.local` / `PromptShield-Demo!2026`.
