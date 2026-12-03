import { redirect } from "next/navigation";
import { ConsoleShell } from "@/components/ConsoleShell";
import { getEnvConfig } from "@/lib/env";
import { getConsoleContext } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getConsoleContext();
  if (!ctx) {
    redirect("/login");
  }

  const env = getEnvConfig();

  return (
    <ConsoleShell
      userEmail={ctx.user.email}
      orgName={ctx.activeMembership.organization.name}
      role={ctx.activeMembership.role}
      twoFactorEnabled={ctx.user.twoFactorEnabled}
      providerMode={env.defaultProviderMode === "gemini" ? "LIVE_PROVIDER_MODE" : "MOCK_MODE"}
    >
      {children}
    </ConsoleShell>
  );
}
