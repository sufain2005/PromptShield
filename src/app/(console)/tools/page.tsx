"use client";

import { useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/StatusViews";
import { useConsoleFetch } from "@/lib/use-console-fetch";

interface ToolDef {
  id: string;
  name: string;
  description: string;
  readOnly: boolean;
  requiresApproval: boolean;
  enabled: boolean;
}

interface ApprovalRow {
  id: string;
  toolName: string;
  requestedByUserId: string;
  parametersJson: Record<string, unknown>;
  parametersHash: string;
  status: string;
  expiresAt: string;
  executedAt: string | null;
}

interface TicketRow {
  id: string;
  ticketNumber: string;
  requesterUserId: string;
  subject: string;
  status: string;
  priority: string;
  publicNotes: string | null;
}

export default function ToolsPage() {
  const { data, loading, error, setError, reload } = useConsoleFetch<{
    definitions: ToolDef[];
    approvals: ApprovalRow[];
    tickets: TicketRow[];
  }>("/api/console/tools");
  const definitions = data?.definitions ?? [];
  const approvals = data?.approvals ?? [];
  const tickets = data?.tickets ?? [];
  const [notice, setNotice] = useState<string | null>(null);

  async function decideApproval(
    approval: ApprovalRow,
    action: "APPROVE_AND_EXECUTE" | "REJECT"
  ) {
    setNotice(null);
    const res = await fetch("/api/console/tools", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        approvalId: approval.id,
        action,
        expectedParametersHash: approval.parametersHash,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.message ?? json?.error?.message ?? "Action rejected");
      return;
    }
    setNotice(json.message ?? "Updated approval state.");
    reload();
  }

  async function toggleTool(def: ToolDef) {
    const res = await fetch("/api/console/tools", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ toolDefinitionId: def.id, enabled: !def.enabled }),
    });
    if (!res.ok) {
      const json = await res.json();
      setError(json?.error?.message ?? "Failed to toggle tool");
      return;
    }
    reload();
  }

  if (loading) return <LoadingState label="Loading deterministic tool broker & approvals..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Tool Permissions & Approval Queue</h1>
        <p className="mt-1 text-sm text-slate-600">
          Models may propose actions, never authorise them. Every approved write is bound to its exact SHA-256
          parameter hash, expiry, current ownership, and executes at most once via idempotency keys.
        </p>
      </div>

      {notice && (
        <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950">
          {notice}
        </div>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Registered Tools</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {definitions.map((d) => (
            <div key={d.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-bold text-slate-900">{d.name}</span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold">
                  {d.readOnly ? "Read-Only" : "Requires Approval"}
                </span>
              </div>
              <p className="text-xs text-slate-600">{d.description}</p>
              <button
                type="button"
                onClick={() => toggleTool(d)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  d.enabled ? "bg-emerald-100 text-emerald-900" : "bg-rose-100 text-rose-900"
                }`}
              >
                {d.enabled ? "Enabled (Click to Disable)" : "Disabled (Click to Enable)"}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Proposed Tool Approvals</h2>
        {approvals.length === 0 ? (
          <EmptyState
            title="No proposed tool approvals yet"
            description="Propose a synthetic ticket update in the Playground to see the approval workflow."
          />
        ) : (
          <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="approvals-cap">
            <table>
              <caption id="approvals-cap" className="visually-hidden">
                Tool approval queue
              </caption>
              <thead>
                <tr>
                  <th scope="col">Tool</th>
                  <th scope="col">Requested By</th>
                  <th scope="col">Exact Parameters</th>
                  <th scope="col">Param Hash</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {approvals.map((a) => (
                  <tr key={a.id}>
                    <th scope="row" className="font-mono text-xs">{a.toolName}</th>
                    <td data-label="Requested By" className="font-mono text-xs">{a.requestedByUserId}</td>
                    <td data-label="Parameters">
                      <pre className="max-w-xs overflow-auto text-[11px]">{JSON.stringify(a.parametersJson, null, 2)}</pre>
                    </td>
                    <td data-label="Hash" className="font-mono text-xs">{a.parametersHash.slice(0, 14)}…</td>
                    <td data-label="Status">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold">{a.status}</span>
                    </td>
                    <td data-label="Actions" className="space-x-2">
                      {a.status === "PENDING" && (
                        <>
                          <button
                            type="button"
                            onClick={() => decideApproval(a, "APPROVE_AND_EXECUTE")}
                            className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Approve & Execute Once
                          </button>
                          <button
                            type="button"
                            onClick={() => decideApproval(a, "REJECT")}
                            className="rounded bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Synthetic Support Tickets (Current State)</h2>
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="tickets-cap">
          <table>
            <caption id="tickets-cap" className="visually-hidden">
              Synthetic support tickets in current organisation
            </caption>
            <thead>
              <tr>
                <th scope="col">Ticket #</th>
                <th scope="col">Requester</th>
                <th scope="col">Subject</th>
                <th scope="col">Status</th>
                <th scope="col">Priority</th>
                <th scope="col">Public Notes</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map((t) => (
                <tr key={t.id}>
                  <th scope="row" className="font-mono text-xs">{t.ticketNumber}</th>
                  <td data-label="Requester" className="font-mono text-xs">{t.requesterUserId}</td>
                  <td data-label="Subject">{t.subject}</td>
                  <td data-label="Status">{t.status}</td>
                  <td data-label="Priority">{t.priority}</td>
                  <td data-label="Notes" className="text-xs text-slate-600">{t.publicNotes ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
