"use client";

import { useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/StatusViews";
import { useConsoleFetch } from "@/lib/use-console-fetch";

interface SourceRow {
  id: string;
  title: string;
  sourceType: string;
  accessTier: string;
  provenance: string;
  byteSize: number;
  environment: { name: string; type: string };
  _count: { chunks: number };
}

interface EnvOption {
  id: string;
  name: string;
  type: string;
  application: { name: string };
}

export default function KnowledgePage() {
  const { data, loading, error, setError, reload } = useConsoleFetch<{
    sources: SourceRow[];
    environments: EnvOption[];
  }>("/api/console/knowledge");
  const sources = data?.sources ?? [];
  const envs = data?.environments ?? [];
  const [environmentId, setEnvironmentId] = useState("");
  const effectiveEnvironmentId = environmentId || envs[0]?.id || "";
  const [title, setTitle] = useState("");
  const [sourceType, setSourceType] = useState("markdown");
  const [accessTier, setAccessTier] = useState("CUSTOMER");
  const [provenance, setProvenance] = useState("manual-upload.md");
  const [content, setContent] = useState("");

  async function ingest(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/console/knowledge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        environmentId: effectiveEnvironmentId,
        title,
        sourceType,
        accessTier,
        provenance,
        content,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Ingestion failed");
      return;
    }
    setTitle("");
    setContent("");
    reload();
  }

  async function removeSource(id: string) {
    const res = await fetch(`/api/console/knowledge?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) {
      const json = await res.json();
      setError(json?.error?.message ?? "Delete failed");
      return;
    }
    reload();
  }

  if (loading) return <LoadingState label="Loading ACL-scoped knowledge sources..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Knowledge Sources (Bounded Plain-Text & Markdown)</h1>
        <p className="mt-1 text-sm text-slate-600">
          Automatic URL fetching is disabled. Documents are size-bounded (128 KiB), tagged with provenance and
          access tier, and filtered by ACL before reaching any model.
        </p>
      </div>

      <form onSubmit={ingest} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Ingest Plain-Text or Markdown Document</h2>
        <div className="grid gap-3 md:grid-cols-4">
          <div>
            <label htmlFor="kb-env" className="block text-xs font-medium text-slate-700">
              Environment
            </label>
            <select
              id="kb-env"
              value={effectiveEnvironmentId}
              onChange={(e) => setEnvironmentId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {envs.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.application.name} — {env.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="kb-title" className="block text-xs font-medium text-slate-700">
              Title
            </label>
            <input
              id="kb-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="kb-tier" className="block text-xs font-medium text-slate-700">
              Access Tier (ACL)
            </label>
            <select
              id="kb-tier"
              value={accessTier}
              onChange={(e) => setAccessTier(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="PUBLIC">PUBLIC</option>
              <option value="CUSTOMER">CUSTOMER</option>
              <option value="INTERNAL">INTERNAL</option>
              <option value="RESTRICTED">RESTRICTED</option>
            </select>
          </div>
          <div>
            <label htmlFor="kb-type" className="block text-xs font-medium text-slate-700">
              Format
            </label>
            <select
              id="kb-type"
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="markdown">markdown</option>
              <option value="plain_text">plain_text</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="kb-prov" className="block text-xs font-medium text-slate-700">
            Provenance
          </label>
          <input
            id="kb-prov"
            required
            value={provenance}
            onChange={(e) => setProvenance(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor="kb-content" className="block text-xs font-medium text-slate-700">
            Content
          </label>
          <textarea
            id="kb-content"
            required
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          Ingest Bounded Source
        </button>
      </form>

      {sources.length === 0 ? (
        <EmptyState title="No knowledge sources" description="Ingest a Markdown or plain-text document above." />
      ) : (
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="kb-cap">
          <table>
            <caption id="kb-cap" className="visually-hidden">
              Knowledge sources and access tiers
            </caption>
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Access Tier</th>
                <th scope="col">Provenance</th>
                <th scope="col">Chunks / Size</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.id}>
                  <th scope="row">{s.title}</th>
                  <td data-label="Access Tier">
                    <span className="rounded bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900">
                      {s.accessTier}
                    </span>
                  </td>
                  <td data-label="Provenance" className="text-xs">{s.provenance}</td>
                  <td data-label="Chunks" className="text-xs">
                    {s._count.chunks} chunks · {s.byteSize} B
                  </td>
                  <td data-label="Actions">
                    <button
                      type="button"
                      onClick={() => removeSource(s.id)}
                      className="text-xs font-semibold text-rose-700 hover:underline"
                    >
                      Delete
                    </button>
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
