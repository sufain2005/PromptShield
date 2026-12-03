"use client";

import { useRef, useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/StatusViews";
import { useConsoleFetch } from "@/lib/use-console-fetch";

interface AppRecord {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  clientType: string;
  environments: Array<{
    id: string;
    name: string;
    type: string;
    providerAllowlistKey: string;
    approvedModel: string;
    systemInstructions: string;
    maxInputChars: number;
    maxOutputTokens: number;
    dailyTokenBudget: number;
    dailyCostBudgetUsd: number;
    writeToolsDisabled: boolean;
    capturePrompts: boolean;
    captureResponses: boolean;
    activePolicy: { name: string; versionNumber: number } | null;
    apiKeys: Array<{
      id: string;
      name: string;
      keyPrefix: string;
      status: string;
      expiresAt: string | null;
      lastUsedAt: string | null;
    }>;
  }>;
}

interface CredRecord {
  id: string;
  providerKey: string;
  label: string;
  keyVersion: number;
  status: string;
  lastAccessedAt: string | null;
}

export default function ApplicationsPage() {
  const { data, loading, error, setError, reload } = useConsoleFetch<{
    applications: AppRecord[];
    providerCredentials: CredRecord[];
  }>("/api/console/applications");
  const apps = data?.applications ?? [];
  const creds = data?.providerCredentials ?? [];
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [clientType, setClientType] = useState("flutter-via-node-backend");
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [credLabel, setCredLabel] = useState("");
  const [credSecret, setCredSecret] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);

  async function createApp(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/console/applications", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, slug, clientType }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Create failed");
      return;
    }
    setName("");
    setSlug("");
    reload();
  }

  async function keyAction(payload: Record<string, unknown>) {
    const res = await fetch("/api/console/keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Key action failed");
      return;
    }
    if (json.rawKeyOnce) {
      setRevealedKey(json.rawKeyOnce);
      dialogRef.current?.showModal();
    }
    reload();
  }

  async function toggleEnvSetting(environmentId: string, patch: Record<string, unknown>) {
    const res = await fetch("/api/console/applications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ environmentId, ...patch }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? "Update failed");
      return;
    }
    reload();
  }

  async function storeGeminiCredential(e: React.FormEvent) {
    e.preventDefault();
    await keyAction({
      action: "ADD_PROVIDER_CREDENTIAL",
      providerKey: "google-gemini",
      label: credLabel,
      secretValue: credSecret,
    });
    setCredLabel("");
    setCredSecret("");
  }

  if (loading) return <LoadingState label="Loading connected applications..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Connected Applications & Credentials</h1>
        <p className="mt-1 text-sm text-slate-600">
          API keys are hashed on the server with HMAC-SHA256. Provider credentials are AES-256-GCM encrypted at rest
          and never sent to browser or Flutter clients.
        </p>
      </div>

      <dialog ref={dialogRef} aria-labelledby="key-dialog-title" className="bg-white text-slate-900">
        <h1 id="key-dialog-title" className="text-lg font-bold">
          Copy New API Key (Shown Once)
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Store this key only on your trusted Node.js backend. PromptShield stores only its cryptographic hash.
        </p>
        <pre className="mt-3 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-emerald-300">
          {revealedKey}
        </pre>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Done
          </button>
        </div>
      </dialog>

      <section className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={createApp} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Register Connected Application</h2>
          <div>
            <label htmlFor="app-name" className="block text-xs font-medium text-slate-700">
              Application Name
            </label>
            <input
              id="app-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. BusYaavaga Web Portal"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="app-slug" className="block text-xs font-medium text-slate-700">
                Slug (lowercase)
              </label>
              <input
                id="app-slug"
                required
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="busyaavaga-web"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="app-client" className="block text-xs font-medium text-slate-700">
                Architecture Pattern
              </label>
              <select
                id="app-client"
                value={clientType}
                onChange={(e) => setClientType(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="flutter-via-node-backend">Flutter via Node.js Backend</option>
                <option value="web-via-node-backend">Web via Node.js Backend</option>
                <option value="node-backend">Node.js Backend Service</option>
              </select>
            </div>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Create Application
          </button>
        </form>

        <form onSubmit={storeGeminiCredential} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Encrypted Outbound Gemini Credential</h2>
          <p className="text-xs text-slate-600">
            Optional. Keep unconfigured to stay strictly in local Mock Mode.
          </p>
          <div>
            <label htmlFor="cred-label" className="block text-xs font-medium text-slate-700">
              Label
            </label>
            <input
              id="cred-label"
              required
              value={credLabel}
              onChange={(e) => setCredLabel(e.target.value)}
              placeholder="Gemini Dev Key"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="cred-secret" className="block text-xs font-medium text-slate-700">
              API Key (Encrypted at Rest via AES-256-GCM)
            </label>
            <input
              id="cred-secret"
              type="password"
              required
              value={credSecret}
              onChange={(e) => setCredSecret(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Encrypt & Store Credential
          </button>

          {creds.length > 0 && (
            <ul className="mt-3 space-y-2 border-t border-slate-200 pt-3 text-xs">
              {creds.map((c) => (
                <li key={c.id} className="flex items-center justify-between">
                  <span>
                    {c.label} ({c.providerKey}) · <strong>{c.status}</strong>
                  </span>
                  {c.status === "ACTIVE" && (
                    <button
                      type="button"
                      onClick={() => keyAction({ action: "REVOKE_PROVIDER_CREDENTIAL", credentialId: c.id })}
                      className="text-rose-700 hover:underline"
                    >
                      Revoke
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </form>
      </section>

      {apps.length === 0 ? (
        <EmptyState title="No connected applications" description="Register an application above." />
      ) : (
        apps.map((app) => (
          <section key={app.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{app.name}</h2>
                <p className="text-xs text-slate-600">
                  Slug: <code>{app.slug}</code> · Client: {app.clientType}
                </p>
              </div>
            </div>

            {app.environments.map((env) => (
              <div key={env.id} className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {env.name} ({env.type})
                    </h3>
                    <p className="text-xs text-slate-600">
                      Provider: <code>{env.providerAllowlistKey}</code> · Model: <code>{env.approvedModel}</code> ·
                      Policy: {env.activePolicy ? `${env.activePolicy.name} v${env.activePolicy.versionNumber}` : "None"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        keyAction({
                          action: "CREATE_API_KEY",
                          environmentId: env.id,
                          name: `${app.slug}-${env.name}-key`,
                        })
                      }
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      Issue API Key
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleEnvSetting(env.id, { capturePrompts: !env.capturePrompts })}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      {env.capturePrompts ? "Prompt Capture: ON (Redacted)" : "Logging: Metadata Only"}
                    </button>
                  </div>
                </div>

                {env.apiKeys.length > 0 && (
                  <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label={`API keys for ${env.name}`}>
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Name</th>
                          <th scope="col">Prefix</th>
                          <th scope="col">Status</th>
                          <th scope="col">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {env.apiKeys.map((k) => (
                          <tr key={k.id}>
                            <th scope="row">{k.name}</th>
                            <td data-label="Prefix" className="font-mono text-xs">{k.keyPrefix}…</td>
                            <td data-label="Status">{k.status}</td>
                            <td data-label="Actions" className="space-x-2">
                              {k.status === "ACTIVE" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => keyAction({ action: "ROTATE_API_KEY", apiKeyId: k.id })}
                                    className="text-xs font-semibold text-indigo-700 hover:underline"
                                  >
                                    Rotate
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => keyAction({ action: "REVOKE_API_KEY", apiKeyId: k.id })}
                                    className="text-xs font-semibold text-rose-700 hover:underline"
                                  >
                                    Revoke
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
              </div>
            ))}
          </section>
        ))
      )}
    </div>
  );
}
