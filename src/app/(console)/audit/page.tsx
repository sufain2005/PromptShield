"use client";

import { useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/StatusViews";
import { useConsoleFetch } from "@/lib/use-console-fetch";

interface HealthState {
  status: string;
  database: { connected: boolean; error: string | null };
  provider: { defaultMode: string; geminiKeyConfigured: boolean };
  workerQueue: { pendingJobs: number; runningJobs: number; deadLetterJobs: number };
  integrations: { sentinelDeskConfigured: boolean };
}

interface AuditRow {
  id: string;
  action: string;
  actorType: string;
  resourceType: string;
  resourceId: string | null;
  createdAt: string;
  actor: { email: string; name: string } | null;
  detailsJson: Record<string, unknown> | null;
}

interface JobRow {
  id: string;
  type: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  lockedBy: string | null;
  lastError: string | null;
}

export default function AuditPage() {
  const healthFetch = useConsoleFetch<HealthState>("/api/health");
  const auditFetch = useConsoleFetch<{ logs: AuditRow[]; jobs: JobRow[] }>("/api/console/audit");
  const health = healthFetch.data;
  const logs = auditFetch.data?.logs ?? [];
  const jobs = auditFetch.data?.jobs ?? [];
  const [notice, setNotice] = useState<string | null>(null);
  const loading = healthFetch.loading || auditFetch.loading;
  const error = auditFetch.error || healthFetch.error;

  function reload() {
    healthFetch.reload();
    auditFetch.reload();
  }

  async function triggerExport(action: "EXPORT_SENTINEL" | "EXPORT_JSON_SNAPSHOT") {
    setNotice(null);
    const res = await fetch("/api/console/audit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const json = await res.json();
    if (!res.ok) {
      auditFetch.setError(json?.error?.message ?? "Export failed");
      return;
    }
    if (action === "EXPORT_SENTINEL") {
      setNotice(json.statusMessage);
    } else {
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `promptshield-metadata-export-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice("Downloaded metadata-only organisation snapshot.");
    }
    reload();
  }

  if (loading) return <LoadingState label="Loading audit history and operational health..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Audit History & Operational Health</h1>
          <p className="mt-1 text-sm text-slate-600">
            Immutable operational audit trail, durable evaluation queue health, metadata exports, and optional
            Sentinel Desk integration.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => triggerExport("EXPORT_JSON_SNAPSHOT")}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            Export Metadata JSON
          </button>
          <button
            type="button"
            onClick={() => triggerExport("EXPORT_SENTINEL")}
            className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Push to Sentinel Desk ({health?.integrations.sentinelDeskConfigured ? "Configured" : "Disabled"})
          </button>
        </div>
      </div>

      {notice && (
        <div role="status" className="rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm text-sky-950">
          {notice}
        </div>
      )}

      {health && (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
            <div className="text-slate-500">PostgreSQL Health</div>
            <div className="mt-1 text-base font-bold text-slate-900">
              {health.database.connected ? "Connected" : "Degraded"}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
            <div className="text-slate-500">Default Provider Mode</div>
            <div className="mt-1 text-base font-bold text-slate-900">{health.provider.defaultMode}</div>
            <div>Gemini Key: {health.provider.geminiKeyConfigured ? "Configured" : "Not Set"}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
            <div className="text-slate-500">Eval Worker Queue</div>
            <div className="mt-1 text-base font-bold text-slate-900">
              {health.workerQueue.pendingJobs} pending · {health.workerQueue.runningJobs} running
            </div>
            <div>{health.workerQueue.deadLetterJobs} dead-letter</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
            <div className="text-slate-500">Sentinel Desk Export</div>
            <div className="mt-1 text-base font-bold text-slate-900">
              {health.integrations.sentinelDeskConfigured ? "Enabled" : "Disabled"}
            </div>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Durable Evaluation Worker Jobs</h2>
        {jobs.length === 0 ? (
          <EmptyState title="No durable jobs queued" description="Queue an evaluation run to inspect worker jobs." />
        ) : (
          <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="Worker jobs">
            <table>
              <thead>
                <tr>
                  <th scope="col">Job ID</th>
                  <th scope="col">Type</th>
                  <th scope="col">Status</th>
                  <th scope="col">Attempts</th>
                  <th scope="col">Locked By</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <th scope="row" className="font-mono text-xs">{j.id}</th>
                    <td data-label="Type">{j.type}</td>
                    <td data-label="Status">{j.status}</td>
                    <td data-label="Attempts">
                      {j.attempts}/{j.maxAttempts}
                    </td>
                    <td data-label="Locked By" className="font-mono text-xs">{j.lockedBy ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Audit Trail</h2>
        {logs.length === 0 ? (
          <EmptyState title="No audit events" description="Actions on keys, policies, tools, and evals appear here." />
        ) : (
          <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="Audit trail">
            <table>
              <thead>
                <tr>
                  <th scope="col">Action</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Resource</th>
                  <th scope="col">Details</th>
                  <th scope="col">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <th scope="row" className="font-mono text-xs">{l.action}</th>
                    <td data-label="Actor" className="text-xs">{l.actor?.email ?? l.actorType}</td>
                    <td data-label="Resource" className="text-xs">
                      {l.resourceType} {l.resourceId ? `(${l.resourceId.slice(0, 10)}…)` : ""}
                    </td>
                    <td data-label="Details" className="font-mono text-[11px]">
                      {l.detailsJson ? JSON.stringify(l.detailsJson) : "—"}
                    </td>
                    <td data-label="Timestamp" className="text-xs">
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
