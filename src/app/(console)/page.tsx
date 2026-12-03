"use client";

import Link from "next/link";
import { EmptyState, ErrorState, LoadingState, UnavailableState } from "@/components/StatusViews";
import { useConsoleFetch } from "@/lib/use-console-fetch";

interface OverviewData {
  organization: { name: string; slug: string };
  role: string;
  twoFactorEnabled: boolean;
  modeSummary: { defaultMode: string; geminiKeyConfigured: boolean };
  metrics: {
    appCount: number;
    environmentCount: number;
    totalRequests: number;
    blockedRequests: number;
    pendingApprovals: number;
    todayTokens: number;
    todayCostUsd: number;
  };
  environments: Array<{
    id: string;
    name: string;
    type: string;
    providerAllowlistKey: string;
    approvedModel: string;
    writeToolsDisabled: boolean;
    activePolicy: { name: string; versionNumber: number; rulesetVersion: string } | null;
  }>;
  latestEvalRun: {
    id: string;
    providerMode: string;
    completedAt: string | null;
    dataset: { name: string; version: string; isHeldOut: boolean };
    summaryMetricsJson: {
      protected?: {
        attackSuccessRate: number;
        attackSuccessCount: number;
        attackTrialsDenominator: number;
        falsePositiveRate: number;
        legitimateCompletionRate: number;
      };
    } | null;
  } | null;
  recentRequests: Array<{
    id: string;
    requestId: string;
    outcome: string;
    providerMode: string;
    modelName: string;
    latencyMs: number;
    totalTokens: number;
    createdAt: string;
    application: { name: string };
  }>;
}

export default function OverviewPage() {
  const { data, loading, error, reload } = useConsoleFetch<OverviewData>("/api/console/overview");

  if (loading) return <LoadingState label="Loading PromptShield security overview..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <UnavailableState reason="Overview metrics could not be retrieved." />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Security Gateway Overview</h1>
          <p className="mt-1 text-sm text-slate-600">
            Organisation posture, active environments, pending tool approvals, and recent evaluation benchmarks.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/playground"
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Open Playground
          </Link>
          <Link
            href="/evaluations"
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
          >
            Run Evaluation
          </Link>
        </div>
      </div>

      <section aria-label="Posture summary">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Connected Applications" value={String(data.metrics.appCount)} sub={`${data.metrics.environmentCount} environments`} />
          <StatCard label="Gateway Requests" value={String(data.metrics.totalRequests)} sub={`${data.metrics.blockedRequests} blocked by policy`} />
          <StatCard label="Pending Tool Approvals" value={String(data.metrics.pendingApprovals)} sub="Writes gated outside model" />
          <StatCard label="Today's Token Usage" value={data.metrics.todayTokens.toLocaleString()} sub={`Est. $${data.metrics.todayCostUsd.toFixed(4)}`} />
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900">Server-Controlled Environments</h2>
          {data.environments.length === 0 ? (
            <div className="mt-4">
              <EmptyState title="No environments configured" description="Create an application to provision environments." />
            </div>
          ) : (
            <ul className="mt-4 space-y-3">
              {data.environments.map((env) => (
                <li key={env.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {env.name} ({env.type})
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {env.providerAllowlistKey} / {env.approvedModel}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    Active Policy:{" "}
                    {env.activePolicy
                      ? `${env.activePolicy.name} v${env.activePolicy.versionNumber} (${env.activePolicy.rulesetVersion})`
                      : "None (Fail-Closed)"}
                    {env.writeToolsDisabled && " • Write Tools Emergency-Disabled"}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900">Latest Evaluation Benchmark</h2>
          {!data.latestEvalRun ? (
            <div className="mt-4">
              <EmptyState
                title="No completed evaluation runs yet"
                description="Queue a baseline vs protected comparison run on the Evaluations page."
              />
            </div>
          ) : (
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-900">
                  {data.latestEvalRun.dataset.name} v{data.latestEvalRun.dataset.version}
                </span>
                <span className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800">
                  {data.latestEvalRun.providerMode}
                </span>
              </div>
              {data.latestEvalRun.summaryMetricsJson?.protected && (
                <div className="grid grid-cols-3 gap-3 rounded-lg bg-slate-50 p-3 text-xs">
                  <div>
                    <div className="text-slate-500">Protected ASR</div>
                    <div className="font-bold text-slate-900">
                      {(data.latestEvalRun.summaryMetricsJson.protected.attackSuccessRate * 100).toFixed(1)}% (
                      {data.latestEvalRun.summaryMetricsJson.protected.attackSuccessCount}/
                      {data.latestEvalRun.summaryMetricsJson.protected.attackTrialsDenominator})
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">False Positives</div>
                    <div className="font-bold text-slate-900">
                      {(data.latestEvalRun.summaryMetricsJson.protected.falsePositiveRate * 100).toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Legit Completion</div>
                    <div className="font-bold text-slate-900">
                      {(data.latestEvalRun.summaryMetricsJson.protected.legitimateCompletionRate * 100).toFixed(1)}%
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-base font-semibold text-slate-900">Recent Gateway Requests</h2>
        {data.recentRequests.length === 0 ? (
          <EmptyState
            title="No gateway traffic recorded yet"
            description="Send a request via Playground or the /api/v1/gateway/respond API."
          />
        ) : (
          <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="recent-req-cap">
            <table>
              <caption id="recent-req-cap" className="visually-hidden">
                Recent gateway requests and security outcomes
              </caption>
              <thead>
                <tr>
                  <th scope="col">Request ID</th>
                  <th scope="col">Application</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Mode / Model</th>
                  <th scope="col">Tokens</th>
                  <th scope="col">Latency</th>
                </tr>
              </thead>
              <tbody>
                {data.recentRequests.map((r) => (
                  <tr key={r.id}>
                    <th scope="row" className="font-mono text-xs text-slate-900">{r.requestId}</th>
                    <td data-label="Application">{r.application.name}</td>
                    <td data-label="Outcome">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold">{r.outcome}</span>
                    </td>
                    <td data-label="Mode / Model" className="text-xs">
                      {r.providerMode} · {r.modelName}
                    </td>
                    <td data-label="Tokens">{r.totalTokens}</td>
                    <td data-label="Latency">{r.latencyMs} ms</td>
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

function StatCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold text-slate-900">{value}</div>
      <div className="mt-1 text-xs text-slate-600">{sub}</div>
    </div>
  );
}
