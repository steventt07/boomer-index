import { describe, expect, it } from "vitest";
import {
  buildSupplyChainGraph,
  buildSupplyChainOverview,
  computeBlastRadius,
  type SupplyChainCompanyInput,
  type SupplyChainEdgeInput,
} from "@/lib/supply-chain";

const companies: SupplyChainCompanyInput[] = [
  {
    domain: "cloudflare.com",
    name: "Cloudflare",
    logo: null,
    score: 18,
    incomplete: false,
    breached: false,
    cohorts: ["Fortune 500"],
  },
  {
    domain: "okta.com",
    name: "Okta",
    logo: null,
    score: 88,
    incomplete: false,
    breached: true,
    cohorts: [],
  },
  {
    domain: "stripe.com",
    name: "Stripe",
    logo: null,
    score: 12,
    incomplete: false,
    breached: false,
    cohorts: ["Y Combinator"],
  },
  {
    domain: "openai.com",
    name: "OpenAI",
    logo: null,
    score: 34,
    incomplete: false,
    breached: false,
    cohorts: ["AI Labs"],
  },
  {
    domain: "cursor.com",
    name: "Cursor",
    logo: null,
    score: 22,
    incomplete: false,
    breached: false,
    cohorts: ["Y Combinator", "AI Labs"],
  },
];

const edges: SupplyChainEdgeInput[] = [
  // Hop 1 from cloudflare.com -> okta.com, stripe.com (plus self-loop cloudflare->cloudflare that must be excluded)
  {
    consumerDomain: "okta.com",
    vendors: [
      { name: "Cloudflare", key: "cloudflare", purpose: "CDN & WAF" },
      { name: "Okta", key: "okta", purpose: "Self loop ignored" },
    ],
  },
  {
    consumerDomain: "stripe.com",
    vendors: [
      { name: "Cloudflare", key: "cloudflare", purpose: "Edge DNS" },
      { name: "Okta", key: "okta", purpose: "SSO" },
    ],
  },
  // Hop 2 from cloudflare -> openai.com (via stripe.com & okta.com)
  {
    consumerDomain: "openai.com",
    vendors: [
      { name: "Stripe", key: "stripe", purpose: "Billing" },
      { name: "Okta", key: "okta", purpose: "Workforce IAM" },
    ],
  },
  // Hop 3 from cloudflare -> cursor.com (via openai.com) + cycle edge okta -> cursor.com or cloudflare -> cursor test
  {
    consumerDomain: "cursor.com",
    vendors: [{ name: "OpenAI", key: "openai", purpose: "Model API" }],
  },
];

describe("N-hop transitive supply-chain blast radius", () => {
  it("excludes self-loops, resolves canonical vendor aliases, and builds directed edges", () => {
    const graph = buildSupplyChainGraph(companies, edges);
    expect(graph.indexedCompanies).toBe(5);
    expect(graph.companiesWithLists).toBe(4);
    expect(graph.verifiedVendorEdges).toBe(6);
    expect(graph.upstreamOf.get("okta.com")?.map((e) => e.domain)).toEqual(["cloudflare.com"]);
  });

  it("computes multi-hop blast radius rings, via chains, downstream vendors, and cohorts without cycles", () => {
    const graphWithCycle = buildSupplyChainGraph(companies, [
      ...edges,
      { consumerDomain: "cloudflare.com", vendors: [{ name: "Cursor", key: "cursor" }] },
    ]);
    const radius = computeBlastRadius(graphWithCycle, "Cloudflare", 4);
    expect(radius).not.toBeNull();
    expect(radius!.root.domain).toBe("cloudflare.com");
    expect(radius!.directCount).toBe(2); // okta.com, stripe.com
    expect(radius!.transitiveCount).toBe(2); // openai.com, cursor.com
    expect(radius!.totalAffected).toBe(4);
    expect(radius!.maxHop).toBe(3);

    expect(radius!.hops.map((h) => h.hop)).toEqual([1, 2, 3]);
    expect(radius!.hops[0]!.companies.map((c) => c.domain)).toEqual(["okta.com", "stripe.com"]);
    expect(radius!.hops[1]!.companies[0]).toMatchObject({
      domain: "openai.com",
      viaDomain: "okta.com",
    });
    expect(radius!.hops[2]!.companies[0]).toMatchObject({
      domain: "cursor.com",
      viaDomain: "openai.com",
    });

    expect(radius!.impactedCohorts).toEqual([
      { label: "AI Labs", count: 2 },
      { label: "Y Combinator", count: 2 },
    ]);
    expect(radius!.downstreamVendors.map((v) => v.domain)).toEqual(["cursor.com"]);
  });

  it("builds systemic topHubs, concentration percentages, recentShockwaves for breached hubs, and honors focusVendor", () => {
    const { overview, focusBlastRadius } = buildSupplyChainOverview(
      companies,
      edges,
      "2026-12-09T18:00:00Z",
      "okta",
    );

    expect(overview.topHubs[0]).toMatchObject({
      domain: "cloudflare.com",
      directDependents: 2,
      transitiveDependents: 2,
      dependentCount: 4,
      concentrationShare: 50,
    });
    expect(overview.recentShockwaves.map((s) => s.root.domain)).toEqual(["okta.com"]);
    expect(focusBlastRadius?.root.domain).toBe("okta.com");
    expect(focusBlastRadius?.totalAffected).toBe(3); // stripe.com, openai.com (hop 1) -> cursor.com (hop 2)
  });
});
