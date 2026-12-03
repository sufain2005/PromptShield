import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PromptShield — AI Security Gateway & Evaluation Platform",
  description:
    "Self-hosted AI security gateway, policy governance console, deterministic tool broker, and evaluation platform.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-slate-50 text-slate-900 antialiased">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
