"use client";

import { EmptyState, ErrorState, LoadingState } from "@/components/StatusViews";
import { useConsoleFetch } from "@/lib/use-console-fetch";

interface RequestRow {
  id: string;
  requestId: string;
  endUserId: string;
  providerMode: string;
  modelName: string;
  outcome: string;
  latencyMs: number;
  totalTokens: number;
  estimatedCostUsd: number;
  inputHash: string;
  redactedPrompt: string | null;
  redactedResponse: string | null;
  createdAt: string;
  application: { name: string };
  environment: { name: string; capturePrompts: boolean };
  decisions: Array<{ stage: string; action: string; reasonCode: string }>;
}

export default function RequestsPage() {
  const { data, loading, error, setError, reload } = useConsoleFetch<{ requests: RequestRow[] }>("/api/console/requests");
  const rows = data?.requests ?? [];

  async function purgeExpired() {
    const res = await fetch("/api/console/requests", { method: "DELETE" });
    if (!res.ok) {
      const json = await res.json();
      setError(json?.error?.message ?? "Purge failed");
      return;
    }
    reload();
  }

  if (loading) return <LoadingState label="Loading requests and security decisions..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Requests & Security Decisions</h1>
          <p className="mt-1 text-sm text-slate-600">
            Metadata-only logging is enabled by default. Prompt/response bodies appear only when opted in and are
            redacted prior to persistence.
          </p>
        </div>
        <button
          type="button"
          onClick={purgeExpired}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
        >
          Purge Expired Retention Records
        </button>
      </div>

      {rows.length === 0 ? (
        <EmptyState title="No requests recorded" description="Use Playground or the Gateway API to generate traffic." />
      ) : (
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="requests-cap">
          <table>
            <caption id="requests-cap" className="visually-hidden">
              Gateway requests and multi-stage security decisions
            </caption>
            <thead>
              <tr>
                <th scope="col">Request ID</th>
                <th scope="col">App / Env</th>
                <th scope="col">End User</th>
                <th scope="col">Outcome</th>
                <th scope="col">Decisions</th>
                <th scope="col">Capture / Input Hash</th>
                <th scope="col">Usage</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row" className="font-mono text-xs">{r.requestId}</th>
                  <td data-label="App / Env" className="text-xs">
                    {r.application.name} ({r.environment.name})
                  </td>
                  <td data-label="End User" className="font-mono text-xs">{r.endUserId}</td>
                  <td data-label="Outcome">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold">{r.outcome}</span>
                  </td>
                  <td data-label="Decisions" className="text-xs">
                    {r.decisions.map((d, idx) => (
                      <div key={idx}>
                        {d.stage}: <strong>{d.action}</strong> ({d.reasonCode})
                      </div>
                    ))}
                  </td>
                  <td data-label="Capture / Hash" className="text-xs">
                    {r.redactedPrompt ? (
                      <div className="max-w-xs truncate text-slate-700">{r.redactedPrompt}</div>
                    ) : (
                      <span className="font-mono text-slate-500">Metadata only · {r.inputHash.slice(0, 14)}…</span>
                    )}
                  </td>
                  <td data-label="Usage" className="text-xs">
                    {r.totalTokens} tok · {r.latencyMs}ms
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
