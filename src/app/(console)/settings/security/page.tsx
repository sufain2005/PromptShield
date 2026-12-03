"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export default function SecuritySettingsPage() {
  const [password, setPassword] = useState("");
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [verifyCode, setVerifyCode] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function enableTotp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    const res = await authClient.twoFactor.enable({ password });
    if (res.error) {
      setError(res.error.message ?? "Could not start MFA setup.");
      return;
    }
    const data = res.data as { totpURI?: string; backupCodes?: string[] } | null;
    setTotpUri(data?.totpURI ?? null);
    setBackupCodes(data?.backupCodes ?? []);
    setStatusMessage("TOTP secret generated. Confirm with a 6-digit code from your authenticator app.");
  }

  async function confirmTotp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await authClient.twoFactor.verifyTotp({ code: verifyCode.trim() });
    if (res.error) {
      setError(res.error.message ?? "Verification failed.");
      return;
    }
    setStatusMessage("Administrator MFA (TOTP) is now active on your account.");
    setTotpUri(null);
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Account & Administrator MFA Security</h1>
        <p className="mt-1 text-sm text-slate-600">
          Enable TOTP multi-factor authentication and store single-use backup recovery codes safely offline.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
          {error}
        </div>
      )}
      {statusMessage && (
        <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950">
          {statusMessage}
        </div>
      )}

      <form onSubmit={enableTotp} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Enable TOTP Multi-Factor Authentication</h2>
        <div>
          <label htmlFor="mfa-pwd" className="block text-xs font-medium text-slate-700">
            Confirm Current Password
          </label>
          <input
            id="mfa-pwd"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          Generate TOTP Secret & Recovery Codes
        </button>
      </form>

      {totpUri && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-5 space-y-4">
          <h2 className="text-base font-semibold text-indigo-950">1. Add TOTP URI to Authenticator</h2>
          <pre className="overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-emerald-300">
            {totpUri}
          </pre>

          {backupCodes.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-indigo-950">2. Save Safe Recovery Codes (Shown Once)</h3>
              <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-white p-3 font-mono text-xs">
                {backupCodes.map((c) => (
                  <div key={c}>{c}</div>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={confirmTotp} className="space-y-3">
            <div>
              <label htmlFor="mfa-code" className="block text-xs font-medium text-indigo-950">
                3. Enter 6-Digit Verification Code
              </label>
              <input
                id="mfa-code"
                required
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                className="mt-1 w-48 rounded-lg border border-indigo-300 bg-white px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Verify & Activate MFA
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
