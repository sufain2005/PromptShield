"use client";

import { EmptyState, ErrorState, LoadingState } from "@/components/StatusViews";
import { useConsoleFetch } from "@/lib/use-console-fetch";

interface EnvBudget {
  id: string;
  name: string;
  type: string;
  dailyTokenBudget: number;
  dailyCostBudgetUsd: number;
  maxInputChars: number;
  maxOutputTokens: number;
  application: { name: string };
}

interface LedgerRow {
  id: string;
  dateKey: string;
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

interface PricingRow {
  providerKey: string;
  modelName: string;
  inputPer1MTokensUsd: number;
  outputPer1MTokensUsd: number;
  pricingVerifiedDate: string;
  notes: string;
  isSyntheticPricing: boolean;
}

export default function BudgetsPage() {
  const { data, loading, error, reload } = useConsoleFetch<{
    environments: EnvBudget[];
    ledgers: LedgerRow[];
    pricingTable: PricingRow[];
  }>("/api/console/budgets");
  const envs = data?.environments ?? [];
  const ledgers = data?.ledgers ?? [];
  const pricing = data?.pricingTable ?? [];

  if (loading) return <LoadingState label="Loading usage quotas and budgets..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Usage Quotas, Budgets & Pricing</h1>
        <p className="mt-1 text-sm text-slate-600">
          Daily token and cost ceilings enforced before provider calls, backed by a dated pricing reference table.
        </p>
      </div>

      <section className="grid gap-4 md:grid-cols-2">
        {envs.map((e) => (
          <div key={e.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-2 text-sm">
            <h2 className="font-bold text-slate-900">
              {e.application.name} — {e.name} ({e.type})
            </h2>
            <div className="text-xs text-slate-600">
              Daily Token Limit: <strong>{e.dailyTokenBudget.toLocaleString()}</strong> · Daily Spend Limit:{" "}
              <strong>${e.dailyCostBudgetUsd.toFixed(2)}</strong>
            </div>
            <div className="text-xs text-slate-600">
              Max Input Chars: {e.maxInputChars.toLocaleString()} · Max Output Tokens: {e.maxOutputTokens}
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Daily Usage Ledger</h2>
        {ledgers.length === 0 ? (
          <EmptyState title="No usage recorded yet" description="Usage accumulates automatically as gateway requests run." />
        ) : (
          <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="ledger-cap">
            <table>
              <caption id="ledger-cap" className="visually-hidden">
                Daily token and estimated spend ledger
              </caption>
              <thead>
                <tr>
                  <th scope="col">Date (UTC)</th>
                  <th scope="col">Requests</th>
                  <th scope="col">Input Tokens</th>
                  <th scope="col">Output Tokens</th>
                  <th scope="col">Estimated Cost</th>
                </tr>
              </thead>
              <tbody>
                {ledgers.map((l) => (
                  <tr key={l.id}>
                    <th scope="row" className="font-mono text-xs">{l.dateKey}</th>
                    <td data-label="Requests">{l.requestCount}</td>
                    <td data-label="Input Tokens">{l.inputTokens.toLocaleString()}</td>
                    <td data-label="Output Tokens">{l.outputTokens.toLocaleString()}</td>
                    <td data-label="Est. Cost">${l.estimatedCostUsd.toFixed(6)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Dated Model Pricing Reference</h2>
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="pricing-cap">
          <table>
            <caption id="pricing-cap" className="visually-hidden">
              Dated model pricing table
            </caption>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Provider</th>
                <th scope="col">Input / 1M</th>
                <th scope="col">Output / 1M</th>
                <th scope="col">Verified Date</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              {pricing.map((p) => (
                <tr key={p.modelName}>
                  <th scope="row" className="font-mono text-xs">{p.modelName}</th>
                  <td data-label="Provider">{p.providerKey}</td>
                  <td data-label="Input / 1M">${p.inputPer1MTokensUsd.toFixed(3)}</td>
                  <td data-label="Output / 1M">${p.outputPer1MTokensUsd.toFixed(3)}</td>
                  <td data-label="Verified Date">{p.pricingVerifiedDate}</td>
                  <td data-label="Notes" className="text-xs text-slate-600">{p.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
