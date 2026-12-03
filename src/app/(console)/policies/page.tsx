"use client";

import { useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/StatusViews";
import { useConsoleFetch } from "@/lib/use-console-fetch";

interface PolicyRow {
  id: string;
  versionNumber: number;
  name: string;
  description: string | null;
  environmentType: string;
  status: string;
  rulesetVersion: string;
  approvedAt: string | null;
}

interface EnvSummary {
  id: string;
  name: string;
  type: string;
  activePolicyVersionId: string | null;
  writeToolsDisabled: boolean;
}

export default function PoliciesPage() {
  const { data, loading, error, setError, reload } = useConsoleFetch<{
    policies: PolicyRow[];
    environments: EnvSummary[];
  }>("/api/console/policies");
  const policies = data?.policies ?? [];
  const envs = data?.environments ?? [];
  const [name, setName] = useState("");
  const [environmentType, setEnvironmentType] = useState("PRODUCTION");
  const [blockThreshold, setBlockThreshold] = useState(65);
  const [reviewThreshold, setReviewThreshold] = useState(30);

  async function createDraft(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/console/policies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, environmentType, blockThreshold, reviewThreshold }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Failed to create draft policy");
      return;
    }
    setName("");
    reload();
  }

  async function transition(policyId: string, action: "MARK_APPROVED" | "ACTIVATE" | "ROLLBACK") {
    const res = await fetch("/api/console/policies", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ policyId, action }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Policy transition failed");
      return;
    }
    reload();
  }

  async function toggleWriteTools(env: EnvSummary) {
    const res = await fetch("/api/console/applications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        environmentId: env.id,
        writeToolsDisabled: !env.writeToolsDisabled,
      }),
    });
    if (!res.ok) {
      const json = await res.json();
      setError(json?.error?.message ?? "Toggle failed");
      return;
    }
    reload();
  }

  if (loading) return <LoadingState label="Loading versioned policies..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Versioned Policies & Release Governance</h1>
        <p className="mt-1 text-sm text-slate-600">
          Separate development and production policies with Draft → Tested → Approved → Active promotion and
          audited rollback.
        </p>
      </div>

      <section className="rounded-xl border border-rose-200 bg-rose-50 p-4">
        <h2 className="text-sm font-bold text-rose-950">Emergency Write-Tool Kill Switch</h2>
        <div className="mt-3 flex flex-wrap gap-3">
          {envs.map((env) => (
            <button
              key={env.id}
              type="button"
              onClick={() => toggleWriteTools(env)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                env.writeToolsDisabled
                  ? "bg-rose-700 text-white"
                  : "border border-rose-300 bg-white text-rose-900 hover:bg-rose-100"
              }`}
            >
              {env.name} ({env.type}): {env.writeToolsDisabled ? "WRITE TOOLS DISABLED" : "Write Tools Enabled — Click to Disable"}
            </button>
          ))}
        </div>
      </section>

      <form onSubmit={createDraft} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Create Draft Policy Version</h2>
        <div className="grid gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <label htmlFor="pol-name" className="block text-xs font-medium text-slate-700">
              Policy Name
            </label>
            <input
              id="pol-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Strict Production Guardrails v3"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="pol-env" className="block text-xs font-medium text-slate-700">
              Target Environment
            </label>
            <select
              id="pol-env"
              value={environmentType}
              onChange={(e) => setEnvironmentType(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="DEVELOPMENT">DEVELOPMENT</option>
              <option value="STAGING">STAGING</option>
              <option value="PRODUCTION">PRODUCTION</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="pol-block" className="block text-xs font-medium text-slate-700">
                Block ≥
              </label>
              <input
                id="pol-block"
                type="number"
                value={blockThreshold}
                onChange={(e) => setBlockThreshold(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="pol-rev" className="block text-xs font-medium text-slate-700">
                Review ≥
              </label>
              <input
                id="pol-rev"
                type="number"
                value={reviewThreshold}
                onChange={(e) => setReviewThreshold(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>
        <button
          type="submit"
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          Create Draft
        </button>
      </form>

      {policies.length === 0 ? (
        <EmptyState title="No policy versions found" description="Create a draft policy above." />
      ) : (
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="policies-cap">
          <table>
            <caption id="policies-cap" className="visually-hidden">
              Versioned security policies
            </caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Version</th>
                <th scope="col">Environment</th>
                <th scope="col">Status</th>
                <th scope="col">Ruleset</th>
                <th scope="col">Governance Actions</th>
              </tr>
            </thead>
            <tbody>
              {policies.map((p) => (
                <tr key={p.id}>
                  <th scope="row">{p.name}</th>
                  <td data-label="Version">v{p.versionNumber}</td>
                  <td data-label="Environment">{p.environmentType}</td>
                  <td data-label="Status">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold">{p.status}</span>
                  </td>
                  <td data-label="Ruleset" className="font-mono text-xs">{p.rulesetVersion}</td>
                  <td data-label="Actions" className="space-x-2">
                    {(p.status === "DRAFT" || p.status === "TESTED") && (
                      <button
                        type="button"
                        onClick={() => transition(p.id, "MARK_APPROVED")}
                        className="rounded bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                      >
                        Approve
                      </button>
                    )}
                    {(p.status === "APPROVED" || p.status === "ROLLED_BACK") && (
                      <button
                        type="button"
                        onClick={() => transition(p.id, "ACTIVATE")}
                        className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Promote Active
                      </button>
                    )}
                    {p.status !== "ACTIVE" && (p.status === "APPROVED" || p.status === "ROLLED_BACK") && (
                      <button
                        type="button"
                        onClick={() => transition(p.id, "ROLLBACK")}
                        className="rounded border border-amber-400 px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-50"
                      >
                        Rollback Here
                      </button>
                    )}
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
