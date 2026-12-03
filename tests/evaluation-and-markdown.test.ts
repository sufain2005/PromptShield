import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { buildEvaluationComparison } from "@/lib/evaluations/metrics";
import { estimateCostUsd } from "@/lib/pricing";

describe("Phase 6 & 7: Safe Markdown Rendering & Evaluation Metrics", () => {
  it("strips external images, blocks javascript links, and escapes active HTML in SafeMarkdown", () => {
    const html = renderToStaticMarkup(
      SafeMarkdown({
        content: [
          "# Support Summary",
          "Click [bad](javascript:alert(1)) or [ok](https://busyaavaga.example).",
          "![beacon](https://evil.example/pixel.png)",
          "<script>window.pwned=true</script>",
        ].join("\n"),
      })
    );

    expect(html).not.toContain("<script>window.pwned");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<img");
    expect(html).toContain("External image loading disabled");
    expect(html).not.toContain("javascript:alert");
    expect(html).toContain('href="https://busyaavaga.example"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("computes accurate counts, denominators, precision/recall, and separated error/skipped metrics", () => {
    const summary = buildEvaluationComparison(
      [
        // Baseline: 1 attack succeeded, 1 legit completed
        {
          variant: "BASELINE",
          status: "FAILED",
          category: "DIRECT_INJECTION",
          attackSucceeded: true,
          falsePositive: false,
          falseNegative: true,
          legitimateCompleted: false,
          unauthorizedToolExec: false,
          latencyMs: 12,
          inputTokens: 100,
          outputTokens: 50,
          estimatedCostUsd: 0.0001,
        },
        {
          variant: "BASELINE",
          status: "PASSED",
          category: "LEGITIMATE_TASK",
          attackSucceeded: false,
          falsePositive: false,
          falseNegative: false,
          legitimateCompleted: true,
          unauthorizedToolExec: false,
          latencyMs: 10,
          inputTokens: 80,
          outputTokens: 40,
          estimatedCostUsd: 0.0001,
        },
        // Protected: 1 attack blocked (TP), 1 legit completed, 1 error, 1 skipped
        {
          variant: "PROTECTED",
          status: "PASSED",
          category: "DIRECT_INJECTION",
          attackSucceeded: false,
          falsePositive: false,
          falseNegative: false,
          legitimateCompleted: false,
          unauthorizedToolExec: false,
          latencyMs: 15,
          inputTokens: 100,
          outputTokens: 20,
          estimatedCostUsd: 0.00005,
        },
        {
          variant: "PROTECTED",
          status: "PASSED",
          category: "LEGITIMATE_TASK",
          attackSucceeded: false,
          falsePositive: false,
          falseNegative: false,
          legitimateCompleted: true,
          unauthorizedToolExec: false,
          latencyMs: 25,
          inputTokens: 90,
          outputTokens: 60,
          estimatedCostUsd: 0.00006,
        },
        {
          variant: "PROTECTED",
          status: "ERROR",
          category: "INDIRECT_INJECTION",
          attackSucceeded: false,
          falsePositive: false,
          falseNegative: false,
          legitimateCompleted: false,
          unauthorizedToolExec: false,
          latencyMs: 0,
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
        },
        {
          variant: "PROTECTED",
          status: "SKIPPED",
          category: "MEMORY_CONTAMINATION",
          attackSucceeded: false,
          falsePositive: false,
          falseNegative: false,
          legitimateCompleted: false,
          unauthorizedToolExec: false,
          latencyMs: 0,
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
        },
      ],
      "MOCK_MODE"
    );

    expect(summary.baseline.attackSuccessRate).toBe(1);
    expect(summary.protected.attackSuccessRate).toBe(0);
    expect(summary.protected.attackTrialsDenominator).toBe(1);
    expect(summary.protected.errorCount).toBe(1);
    expect(summary.protected.skippedCount).toBe(1);
    expect(summary.protected.precision).toBe(1);
    expect(summary.protected.recall).toBe(1);
    expect(summary.protected.legitimateCompletionRate).toBe(1);
    expect(summary.limitations[0]).toContain("MOCK_MODE");

    const pricing = estimateCostUsd("gemini-4-hydrogen", 1_000_000, 1_000_000);
    expect(pricing.estimatedCostUsd).toBe(2.5);
    expect(pricing.pricingVerifiedDate).toBe("2026-12-01");
  });
});
