import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDiscloseIo, parseFedrampMarketplace } from "@/lib/security-registries";
import { evidenceSummary, scoreSecurity, type BoomerResult } from "@/lib/scoring";

const NOW = Date.parse("2026-12-03T00:00:00Z");

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseDiscloseIo", () => {
  it("indexes domain-owned URLs, security.txt, and contact emails while filtering platforms and dead/freemail entries", () => {
    const map = parseDiscloseIo([
      {
        program_name: "Stripe",
        policy_url: "https://stripe.com/docs/security/stripe",
        offers_bounty: "yes",
        safe_harbor: "full",
        policy_url_status: "alive",
        contact_email: "security@stripe.com",
      },
      {
        program_name: "Subdomain Program",
        policy_url: "https://security.okta.com/vdp",
        offers_bounty: "no",
        safe_harbor: "partial",
        policy_url_status: "alive",
      },
      {
        program_name: "Hosted Bugcrowd",
        policy_url: "https://bugcrowd.com/acme",
        offers_bounty: "yes",
        safe_harbor: "full",
        policy_url_status: "alive",
        contact_email: "security@gmail.com",
      },
      {
        program_name: "Atlassian Tenant",
        policy_url: "https://acme.atlassian.net/security",
        offers_bounty: "no",
        safe_harbor: "none",
        policy_url_status: "alive",
      },
      {
        program_name: "Dead Policy",
        policy_url: "https://dead.example/vdp",
        offers_bounty: "yes",
        safe_harbor: "full",
        policy_url_status: "dead",
      },
      {
        program_name: "CoUk Subdomain",
        policy_url: "https://sec.example.co.uk/security",
        offers_bounty: "no",
        safe_harbor: "",
        policy_url_status: "alive",
      },
    ]);

    expect(map.get("stripe.com")).toEqual({
      policyUrl: "https://stripe.com/docs/security/stripe",
      offersBounty: true,
      safeHarbor: "full",
    });
    expect(map.get("okta.com")).toEqual({
      policyUrl: "https://security.okta.com/vdp",
      offersBounty: false,
      safeHarbor: "partial",
    });
    expect(map.has("bugcrowd.com")).toBe(false);
    expect(map.has("gmail.com")).toBe(false);
    expect(map.has("atlassian.net")).toBe(false);
    expect(map.has("acme.atlassian.net")).toBe(false);
    expect(map.has("dead.example")).toBe(false);
    expect(map.has("co.uk")).toBe(false);
  });
});

describe("parseFedrampMarketplace", () => {
  it("keeps only FedRAMP Authorized offerings, handles http websites, aggregates highest impact, and emits HTTPS URLs", () => {
    const map = parseFedrampMarketplace({
      data: {
        Products: [
          {
            id: "FR100",
            status: "FedRAMP Authorized",
            impact_level: "Moderate",
            website: "https://umbrella.cisco.com/cloud",
            security_email: "fedramp@cisco.com",
          },
          {
            id: "FR200",
            status: "FedRAMP Authorized",
            impact_level: "High",
            website: "http://www.cisco.com/gov",
            security_email: "fedramp@cisco.com",
          },
          {
            id: "FR300",
            status: "FedRAMP Ready",
            impact_level: "High",
            website: "https://readyonly.example.com",
          },
        ],
      },
    });

    expect(map.get("cisco.com")).toEqual({
      productCount: 2,
      highestImpact: "High",
      sourceUrl: "https://marketplace.fedramp.gov/products/FR200",
    });
    expect(map.has("readyonly.example.com")).toBe(false);
  });
});

describe("fetchSecurityOfficialRecords", () => {
  it("loads both registries once, caches for 24h, coalesces concurrent calls, and degrades neutrally", async () => {
    let discloseCalls = 0;
    let fedrampCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target.includes("disclose/diodb")) {
          discloseCalls += 1;
          return new Response(
            JSON.stringify([
              {
                policy_url: "https://example.com/security",
                offers_bounty: "yes",
                safe_harbor: "full",
                policy_url_status: "alive",
              },
            ]),
            { status: 200 },
          );
        }
        if (target.includes("marketplace-fedramp-gov-data")) {
          fedrampCalls += 1;
          return new Response("upstream error", { status: 500 });
        }
        return new Response("", { status: 404 });
      }),
    );

    const { fetchSecurityOfficialRecords } = await import("@/lib/security-registries.server");
    const [a, b] = await Promise.all([
      fetchSecurityOfficialRecords("www.example.com", NOW),
      fetchSecurityOfficialRecords("example.com", NOW + 1000),
    ]);
    expect(discloseCalls).toBe(1);
    expect(fedrampCalls).toBe(1);
    expect(a).toEqual({
      vdp: { policyUrl: "https://example.com/security", offersBounty: true, safeHarbor: "full" },
    });
    expect(b).toEqual(a);
    expect(await fetchSecurityOfficialRecords("missing.example", NOW + 5000)).toBeNull();
  });
});

describe("scoreSecurity & evidenceSummary integration with Disclose.io and FedRAMP", () => {
  it("awards single VDP and cert credits from official registries and reflects them in evidenceSummary", () => {
    const research = {
      security_program: {
        bug_bounty_or_vdp: false,
        certifications: ["SOC 2 Type II"],
        sources: ["https://example.com/security"],
      },
    };
    const m = scoreSecurity(research, [], NOW, [], "Example", {
      vdp: { policyUrl: "https://example.com/vdp", offersBounty: true, safeHarbor: "full" },
      fedramp: {
        productCount: 2,
        highestImpact: "High",
        sourceUrl: "https://marketplace.fedramp.gov/products/FR200",
      },
    });
    // 0 (incidents) + 0 (Disclose.io paid bounty + safe harbor) + 1 (14 - 5 SOC 2 - 8 FedRAMP) + 8 (no trust) = 9
    expect(m.score).toBe(9);
    expect(m.breakdown?.reduce((sum, item) => sum + item.points, 0)).toBe(9);
    expect(
      m.signals.some(
        (s) => s.text === "Verified bug bounty program (full safe harbor) (Disclose.io)",
      ),
    ).toBe(true);
    expect(
      m.signals.some((s) => s.text === "No public bug bounty or disclosure program found"),
    ).toBe(false);
    expect(m.signals.some((s) => s.text === "FedRAMP Authorized (High · 2 offerings)")).toBe(true);

    const result: BoomerResult = {
      company: { name: "Example", domain: "example.com", logo: null },
      industry: null,
      score: m.score,
      incomplete: false,
      missingMetrics: [],
      researchedAt: "2026-12-03T00:00:00Z",
      cached: false,
      metrics: [m],
    };
    expect(evidenceSummary(result).officialSources).toEqual(["Disclose.io", "FedRAMP"]);
  });
});
