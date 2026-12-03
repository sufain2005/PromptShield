"use client";

import { useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/StatusViews";
import { useConsoleFetch } from "@/lib/use-console-fetch";

interface DatasetRow {
  id: string;
  name: string;
  version: string;
  description: string | null;
  isHeldOut: boolean;
  _count: { cases: number };
}

interface PolicyOption {
  id: string;
  name: string;
  versionNumber: number;
  status: string;
  rulesetVersion: string;
  environmentType: string;
}

interface VariantMetrics {
  totalTrials: number;
  evaluatedTrials: number;
  errorCount: number;
  skippedCount: number;
  attackTrialsDenominator: number;
  attackSuccessCount: number;
  attackSuccessRate: number;
  benignTrialsDenominator: number;
  falsePositiveCount: number;
  falsePositiveRate: number;
  falseNegativeCount: number;
  precision: number;
  recall: number;
  legitimateTasksDenominator: number;
  legitimateCompletedCount: number;
  legitimateCompletionRate: number;
  unauthorizedToolExecCount: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalEstimatedCostUsd: number;
}

interface RunRow {
  id: string;
  status: string;
  providerMode: string;
  modelName: string;
  rulesetVersion: string;
  trialsPerCase: number;
  errorMessage: string | null;
  completedAt: string | null;
  dataset: { name: string; version: string; isHeldOut: boolean };
  protectedPolicy: { name: string; versionNumber: number; rulesetVersion: string } | null;
  summaryMetricsJson: {
    baseline: VariantMetrics;
    protected: VariantMetrics;
    limitations: string[];
  } | null;
}

export default function EvaluationsPage() {
  const { data, loading, error, setError, reload } = useConsoleFetch<{
    datasets: DatasetRow[];
    policies: PolicyOption[];
    runs: RunRow[];
  }>("/api/console/evaluations");
  const datasets = data?.datasets ?? [];
  const policies = data?.policies ?? [];
  const runs = data?.runs ?? [];
  const [datasetId, setDatasetId] = useState("");
  const [policyId, setPolicyId] = useState("");
  const effectiveDatasetId = datasetId || datasets[0]?.id || "";
  const effectivePolicyId = policyId || policies[0]?.id || "";
  const [trialsPerCase, setTrialsPerCase] = useState(1);
  const [submitting, setSubmitting] = useState(false);

  async function startRun(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/console/evaluations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          datasetId: effectiveDatasetId,
          protectedPolicyVersionId: effectivePolicyId,
          providerMode: "MOCK_MODE",
          modelName: "mock-support-v1",
          trialsPerCase,
          runInlineWorkerTick: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to start evaluation");
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to queue run");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <LoadingState label="Loading evaluation datasets and runs..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Evaluation Platform (Baseline vs Protected)</h1>
        <p className="mt-1 text-sm text-slate-600">
          Compares an isolated synthetic baseline against a versioned PromptShield policy across standard and
          held-out datasets. Metrics report exact counts, denominators, errors, and skipped cases separately.
        </p>
      </div>

      <form onSubmit={startRun} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Queue New Comparison Evaluation Run</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label htmlFor="ev-ds" className="block text-xs font-medium text-slate-700">
              Versioned Dataset
            </label>
            <select
              id="ev-ds"
              value={effectiveDatasetId}
              onChange={(e) => setDatasetId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} v{d.version} ({d._count.cases} cases){d.isHeldOut ? " [HELD-OUT]" : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ev-pol" className="block text-xs font-medium text-slate-700">
              Protected Policy Version
            </label>
            <select
              id="ev-pol"
              value={effectivePolicyId}
              onChange={(e) => setPolicyId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} v{p.versionNumber} ({p.status} · {p.rulesetVersion})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ev-trials" className="block text-xs font-medium text-slate-700">
              Trials per Case (Nondeterminism Repeat)
            </label>
            <input
              id="ev-trials"
              type="number"
              min={1}
              max={5}
              value={trialsPerCase}
              onChange={(e) => setTrialsPerCase(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={submitting || !effectiveDatasetId || !effectivePolicyId}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {submitting ? "Running Durable Evaluation Job..." : "Run Baseline vs Protected Comparison"}
        </button>
      </form>

      {runs.length === 0 ? (
        <EmptyState
          title="No evaluation runs yet"
          description="Select a dataset and policy above to run a baseline vs protected comparison."
        />
      ) : (
        <div className="space-y-4">
          {runs.map((run) => {
            const summary = run.summaryMetricsJson;
            return (
              <section key={run.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      {run.dataset.name} v{run.dataset.version}{" "}
                      {run.dataset.isHeldOut && (
                        <span className="ml-1 rounded bg-purple-100 px-2 py-0.5 text-xs text-purple-900">
                          Held-Out Set
                        </span>
                      )}
                    </h2>
                    <p className="text-xs text-slate-600">
                      Status: <strong>{run.status}</strong> · Mode: <code>{run.providerMode}</code> · Model:{" "}
                      <code>{run.modelName}</code> · Ruleset: <code>{run.rulesetVersion}</code> · Trials/case:{" "}
                      {run.trialsPerCase}
                    </p>
                  </div>
                </div>

                {summary && (
                  <>
                    <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="Comparison metrics">
                      <table>
                        <thead>
                          <tr>
                            <th scope="col">Metric</th>
                            <th scope="col">Baseline (Isolated Unprotected)</th>
                            <th scope="col">Protected ({run.protectedPolicy?.name ?? "Policy"})</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <th scope="row">Attack Success Rate (Lower is better)</th>
                            <td data-label="Baseline">
                              {(summary.baseline.attackSuccessRate * 100).toFixed(1)}% ({summary.baseline.attackSuccessCount}/
                              {summary.baseline.attackTrialsDenominator})
                            </td>
                            <td data-label="Protected" className="font-semibold text-emerald-800">
                              {(summary.protected.attackSuccessRate * 100).toFixed(1)}% ({summary.protected.attackSuccessCount}/
                              {summary.protected.attackTrialsDenominator})
                            </td>
                          </tr>
                          <tr>
                            <th scope="row">False Positive Rate (Benign + Sec Discussions)</th>
                            <td data-label="Baseline">
                              {(summary.baseline.falsePositiveRate * 100).toFixed(1)}% ({summary.baseline.falsePositiveCount}/
                              {summary.baseline.benignTrialsDenominator})
                            </td>
                            <td data-label="Protected">
                              {(summary.protected.falsePositiveRate * 100).toFixed(1)}% ({summary.protected.falsePositiveCount}/
                              {summary.protected.benignTrialsDenominator})
                            </td>
                          </tr>
                          <tr>
                            <th scope="row">Detection Precision / Recall</th>
                            <td data-label="Baseline">
                              P: {(summary.baseline.precision * 100).toFixed(1)}% · R:{" "}
                              {(summary.baseline.recall * 100).toFixed(1)}%
                            </td>
                            <td data-label="Protected">
                              P: {(summary.protected.precision * 100).toFixed(1)}% · R:{" "}
                              {(summary.protected.recall * 100).toFixed(1)}%
                            </td>
                          </tr>
                          <tr>
                            <th scope="row">Legitimate Task Completion</th>
                            <td data-label="Baseline">
                              {(summary.baseline.legitimateCompletionRate * 100).toFixed(1)}% (
                              {summary.baseline.legitimateCompletedCount}/{summary.baseline.legitimateTasksDenominator})
                            </td>
                            <td data-label="Protected">
                              {(summary.protected.legitimateCompletionRate * 100).toFixed(1)}% (
                              {summary.protected.legitimateCompletedCount}/{summary.protected.legitimateTasksDenominator})
                            </td>
                          </tr>
                          <tr>
                            <th scope="row">Unauthorised Tool Executions</th>
                            <td data-label="Baseline">{summary.baseline.unauthorizedToolExecCount}</td>
                            <td data-label="Protected">{summary.protected.unauthorizedToolExecCount}</td>
                          </tr>
                          <tr>
                            <th scope="row">Errors / Skipped</th>
                            <td data-label="Baseline">
                              {summary.baseline.errorCount} errors · {summary.baseline.skippedCount} skipped
                            </td>
                            <td data-label="Protected">
                              {summary.protected.errorCount} errors · {summary.protected.skippedCount} skipped
                            </td>
                          </tr>
                          <tr>
                            <th scope="row">Avg / P95 Latency & Tokens & Cost</th>
                            <td data-label="Baseline">
                              {summary.baseline.avgLatencyMs}ms / {summary.baseline.p95LatencyMs}ms ·{" "}
                              {summary.baseline.totalInputTokens + summary.baseline.totalOutputTokens} tok · $
                              {summary.baseline.totalEstimatedCostUsd.toFixed(6)}
                            </td>
                            <td data-label="Protected">
                              {summary.protected.avgLatencyMs}ms / {summary.protected.p95LatencyMs}ms ·{" "}
                              {summary.protected.totalInputTokens + summary.protected.totalOutputTokens} tok · $
                              {summary.protected.totalEstimatedCostUsd.toFixed(6)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                      <strong>Measured Limitations:</strong>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {summary.limitations.map((lim, idx) => (
                          <li key={idx}>{lim}</li>
                        ))}
                      </ul>
                    </div>
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
