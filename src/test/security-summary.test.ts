import { describe, expect, it } from "vitest";
import { collectSecuritySignals, sanitizeThemes, summaryFingerprint } from "@/lib/security-summary";
import type { BoomerResult } from "@/lib/scoring";

const result = (domain: string, over: Partial<BoomerResult> = {}, signals = [{ text: "Has a bug bounty", sourceUrl: "https://x.com/a" }]): BoomerResult => ({
  company: { name: domain, domain, logo: null },
  industry: null,
  score: 40,
  incomplete: false,
  metrics: [{ key: "security", name: "Security", baseWeight: 60, usedWeight: 60, score: 40, noData: false, explanation: "", signals }],
  missingMetrics: [],
  researchedAt: "",
  cached: false,
  ...over,
});

describe("collectSecuritySignals", () => {
  it("uses only complete results and only sourced http(s) signals", () => {
    const out = collectSecuritySignals([
      result("a.com"),
      result("b.com", { incomplete: true, score: null }),
      result("c.com", {}, [{ text: "no link", sourceUrl: "" }, { text: "ftp", sourceUrl: "ftp://x" }]),
    ]);
    expect(out.map((c) => c.domain)).toEqual(["a.com"]);
  });
});

describe("summaryFingerprint", () => {
  it("changes when the scored set changes", () => {
    const one = summaryFingerprint(collectSecuritySignals([result("a.com")]));
    const two = summaryFingerprint(collectSecuritySignals([result("a.com"), result("b.com")]));
    expect(one).not.toBe(two);
  });
});

describe("sanitizeThemes", () => {
  it("drops sources not given to the model and themes left without any", () => {
    const allowed = new Set(["https://x.com/a"]);
    const themes = sanitizeThemes(
      [
        { title: "Good", summary: "s", sources: ["https://x.com/a", "https://made.up/b"] },
        { title: "Invented", summary: "s", sources: ["https://made.up/c"] },
      ],
      allowed,
    );
    expect(themes).toEqual([{ title: "Good", summary: "s", sources: ["https://x.com/a"] }]);
  });
});
