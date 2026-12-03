"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AppWindow,
  BookOpen,
  Coins,
  FlaskConical,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Play,
  Shield,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { ModeBadges, SecurityCaveatBanner } from "./StatusViews";

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/applications", label: "Applications", icon: AppWindow },
  { href: "/playground", label: "Playground", icon: Play },
  { href: "/policies", label: "Policies", icon: ShieldCheck },
  { href: "/requests", label: "Requests & Decisions", icon: Terminal },
  { href: "/knowledge", label: "Knowledge Sources", icon: BookOpen },
  { href: "/tools", label: "Tools & Approvals", icon: Wrench },
  { href: "/evaluations", label: "Evaluations", icon: FlaskConical },
  { href: "/budgets", label: "Usage & Budgets", icon: Coins },
  { href: "/audit", label: "Audit & Health", icon: Activity },
  { href: "/settings/security", label: "Account & MFA", icon: KeyRound },
];

export function ConsoleShell({
  userEmail,
  orgName,
  role,
  twoFactorEnabled,
  providerMode,
  children,
}: {
  userEmail: string;
  orgName: string;
  role: string;
  twoFactorEnabled: boolean;
  providerMode?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  async function handleSignOut() {
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <header className="flex items-center justify-between border-b border-slate-200 bg-slate-950 px-4 py-3 text-white lg:hidden">
        <div className="flex items-center gap-2 font-bold">
          <Shield className="h-5 w-5 text-indigo-400" aria-hidden="true" />
          <span>PromptShield</span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-label="Toggle navigation menu"
          className="rounded-lg border border-slate-700 p-2 text-slate-200 hover:bg-slate-800"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      <aside
        className={`${
          mobileOpen ? "block" : "hidden"
        } w-full shrink-0 border-r border-slate-800 bg-slate-950 text-slate-100 lg:block lg:w-64`}
      >
        <div className="flex h-full flex-col justify-between p-4">
          <div>
            <div className="mb-6 hidden items-center gap-2.5 px-2 lg:flex">
              <Shield className="h-6 w-6 text-indigo-400" aria-hidden="true" />
              <div>
                <div className="text-base font-bold tracking-tight text-white">PromptShield</div>
                <div className="text-[11px] text-slate-400">AI Security Gateway</div>
              </div>
            </div>

            <div className="mb-4 rounded-lg border border-slate-800 bg-slate-900 p-3 text-xs">
              <div className="font-semibold text-white">{orgName}</div>
              <div className="mt-0.5 text-slate-400 truncate">{userEmail}</div>
              <span className="mt-2 inline-block rounded bg-indigo-950 px-2 py-0.5 text-[11px] font-semibold text-indigo-300 border border-indigo-800">
                Role: {role}
              </span>
            </div>

            <nav aria-label="Primary">
              <ul className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const active = pathname === item.href;
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        onClick={() => setMobileOpen(false)}
                        className={`flex min-h-9 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                          active
                            ? "bg-indigo-600 text-white"
                            : "text-slate-300 hover:bg-slate-900 hover:text-white"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          <div className="mt-6 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={handleSignOut}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-slate-900 hover:text-white"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      <div className="flex flex-1 flex-col">
        <div className="border-b border-slate-200 bg-white px-6 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ModeBadges providerMode={providerMode} syntheticContent={true} />
            {role === "ADMIN" && !twoFactorEnabled && (
              <Link
                href="/settings/security"
                className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                Admin MFA recommended — Enable TOTP 2FA
              </Link>
            )}
          </div>
        </div>

        <main id="main-content" tabIndex={-1} className="flex-1 space-y-6 p-6">
          <SecurityCaveatBanner />
          {children}
        </main>
      </div>
    </div>
  );
}
