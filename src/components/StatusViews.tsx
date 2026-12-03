import { AlertTriangle, CheckCircle2, Cpu, DatabaseZap, Loader2, ShieldAlert } from "lucide-react";

export function ModeBadges({
  providerMode,
  syntheticContent = true,
}: {
  providerMode?: string;
  syntheticContent?: boolean;
}) {
  const isLive = providerMode === "LIVE_PROVIDER_MODE" || providerMode === "gemini";
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Operating mode badges">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
          isLive
            ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
            : "bg-amber-100 text-amber-900 border border-amber-300"
        }`}
      >
        <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
        {isLive ? "Live Provider Mode (Gemini)" : "Mock Mode (Local Deterministic)"}
      </span>
      {syntheticContent && (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300 bg-sky-100 px-2.5 py-1 text-xs font-semibold text-sky-900">
          Synthetic Content
        </span>
      )}
    </div>
  );
}

export function LoadingState({ label = "Loading PromptShield data..." }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600"
    >
      <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <CheckCircle2 className="mx-auto mb-2 h-7 w-7 text-slate-400" aria-hidden="true" />
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 text-sm text-slate-600">{description}</p>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-5 text-rose-900">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
        <div className="flex-1">
          <h2 className="text-sm font-semibold">Request Failed</h2>
          <p className="mt-1 text-sm">{message}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
            >
              Retry
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function UnavailableState({
  title = "Service Unavailable",
  reason,
}: {
  title?: string;
  reason: string;
}) {
  return (
    <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950">
      <div className="flex items-start gap-3">
        <DatabaseZap className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-1 text-sm">{reason}</p>
        </div>
      </div>
    </div>
  );
}

export function SecurityCaveatBanner() {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-100 px-4 py-3 text-xs text-slate-700">
      <div className="flex items-center gap-2 font-semibold text-slate-900">
        <ShieldAlert className="h-4 w-4 text-indigo-700" aria-hidden="true" />
        Honest Security Boundaries
      </div>
      <p className="mt-1">
        PromptShield adds layered input, retrieval, tool-brokerage, and output controls. It does not guarantee
        complete prompt-injection prevention and never replaces ordinary application authentication or authorisation.
      </p>
    </div>
  );
}
