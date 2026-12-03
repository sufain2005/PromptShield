# Backup, Restore, Upgrade & Rollback Procedures

## 1. JSON Metadata & Policy Snapshot Backup
```bash
npm run db:backup
```
Writes a timestamped snapshot under `backups/promptshield-backup-<timestamp>.json` containing organisations, applications, environments, policies, knowledge sources, tickets, datasets, and audit logs. For full database backups in production, combine with `pg_dump`.

## 2. Snapshot Restore
```bash
npm run db:restore -- backups/promptshield-backup-<timestamp>.json
```
Restores organisation and policy version records idempotently via Prisma `upsert`.

## 3. Schema Upgrade & Rollback
1. Backup first (`npm run db:backup` and `pg_dump`).
2. Apply migrations with `npm run db:deploy` (production) or `npm run db:migrate` (local dev).
3. To roll back an application release: revert the container/deployment commit and restore the previous database snapshot if a destructive migration occurred.
4. To roll back a security policy without redeploying: use `/policies` → `Rollback Here` (audited via `POLICY_ROLLED_BACK`).
