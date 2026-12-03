"use client";

import { AlertTriangle, Shield } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth-client";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("admin@busyaavaga.local");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needsTwoFactor, setNeedsTwoFactor] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dbStatus, setDbStatus] = useState<{ connected: boolean; error: string | null } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal })
      .then((r) => r.json())
      .then((json) => {
        if (!controller.signal.aborted && json?.database) {
          setDbStatus(json.database);
        }
      })
      .catch(() => {
        // Ignore transient health check failure
      });
    return () => controller.abort();
  }, []);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await authClient.signIn.email({
        email: email.trim(),
        password,
      });

      if (res.error) {
        setError(res.error.message ?? "Sign-in failed.");
        return;
      }

      if ((res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setNeedsTwoFactor(true);
        return;
      }

      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication service unavailable.");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyTotp(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await authClient.twoFactor.verifyTotp({
        code: totpCode.trim(),
      });
      if (res.error) {
        setError(res.error.message ?? "Invalid 2FA code.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "2FA verification failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main id="main-content" className="flex min-h-dvh items-center justify-center bg-slate-950 p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-white p-8 shadow-xl">
        <div className="flex items-center gap-2.5 text-slate-900">
          <Shield className="h-7 w-7 text-indigo-600" aria-hidden="true" />
          <h1 className="text-xl font-bold">PromptShield Console Sign In</h1>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          Access organisation policies, connected applications, approvals, and security evaluations.
        </p>

        {dbStatus && !dbStatus.connected && (
          <div role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
              PostgreSQL Not Connected Yet
            </div>
            <p className="mt-1">
              Sign-in requires a migrated and seeded database. Create <code>.env</code> from{" "}
              <code>.env.example</code> with your <code>DATABASE_URL</code>, then run{" "}
              <code>npm run db:migrate</code> and <code>npm run db:seed</code>.
            </p>
          </div>
        )}

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900">
            {error}
          </div>
        )}

        {!needsTwoFactor ? (
          <form onSubmit={handleSignIn} className="mt-6 space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-slate-800">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-slate-800">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {loading ? "Signing in..." : "Sign In"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyTotp} className="mt-6 space-y-4">
            <div>
              <label htmlFor="totp-code" className="block text-sm font-medium text-slate-800">
                Authenticator Code (6 digits)
              </label>
              <input
                id="totp-code"
                name="totpCode"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {loading ? "Verifying..." : "Verify MFA Code"}
            </button>
          </form>
        )}

        <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
          <p className="font-semibold text-slate-900">Seeded Synthetic Local Accounts</p>
          <p className="mt-1">
            After running <code className="rounded bg-slate-200 px-1">npm run db:seed</code>, demo accounts use
            password <code className="rounded bg-slate-200 px-1">PromptShield-Demo!2026</code>:
          </p>
          <ul className="mt-2 space-y-1">
            <li>• Admin: <code>admin@busyaavaga.local</code></li>
            <li>• App Developer: <code>dev@busyaavaga.local</code></li>
            <li>• Security Analyst: <code>analyst@busyaavaga.local</code></li>
            <li>• Viewer: <code>viewer@busyaavaga.local</code></li>
            <li>• Isolated Org Admin: <code>admin@acmetransit.local</code></li>
          </ul>
        </div>
      </div>
    </main>
  );
}
