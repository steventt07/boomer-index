import type { BoomerResult } from "./scoring";
import { normalizeVendor, VENDOR_DOMAINS } from "./subprocessors";

export type SupplyChainCompanyInput = {
  domain: string;
  name: string;
  logo: string | null;
  score: number | null;
  incomplete: boolean;
  breached: boolean;
  cohorts?: string[];
};

export type SupplyChainEdgeInput = {
  consumerDomain: string;
  vendors: Array<{
    name: string;
    key: string;
    purpose?: string | undefined;
  }>;
};

export type SupplyChainHubVendor = {
  domain: string;
  name: string;
  score: number | null;
  breached: boolean;
  dependentCount: number;
  directDependents: number;
  transitiveDependents: number;
  concentrationShare: number;
  sampleDependents: Array<{ domain: string; name: string; score: number | null }>;
};

export type BlastRadiusHop = {
  hop: number;
  count: number;
  companies: Array<{
    domain: string;
    name: string;
    score: number | null;
    viaDomain: string;
    viaName: string;
    purpose?: string | undefined;
  }>;
};

export type SupplyChainBlastRadius = {
  root: {
    domain: string;
    name: string;
    score: number | null;
    breached: boolean;
  };
  totalAffected: number;
  directCount: number;
  transitiveCount: number;
  maxHop: number;
  hops: BlastRadiusHop[];
  downstreamVendors: Array<{
    domain: string;
    name: string;
    score: number | null;
    breached: boolean;
    purpose?: string | undefined;
  }>;
  impactedCohorts: Array<{ label: string; count: number }>;
};

export type SupplyChainOverview = {
  indexedCompanies: number;
  companiesWithLists: number;
  verifiedVendorEdges: number;
  topHubs: SupplyChainHubVendor[];
  recentShockwaves: SupplyChainBlastRadius[];
  searchableVendors: Array<{ domain: string; name: string; dependentCount: number }>;
  generatedAt: string;
};

export type SupplyChainGraph = {
  nodes: Map<string, SupplyChainCompanyInput>;
  byName: Map<string, Set<string>>;
  dependentsOf: Map<string, Array<{ domain: string; purpose?: string }>>;
  upstreamOf: Map<string, Array<{ domain: string; purpose?: string }>>;
  companiesWithLists: number;
  verifiedVendorEdges: number;
  indexedCompanies: number;
};

const cleanDomain = (raw: string): string =>
  raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0]
    ?.replace(/\.$/, "") ?? "";

function addNameMapping(byName: Map<string, Set<string>>, name: string, domain: string): void {
  const key = normalizeVendor(name);
  if (!key) return;
  const set = byName.get(key) ?? new Set<string>();
  set.add(domain);
  byName.set(key, set);
}

export function resolveVendorToDomain(
  vendorQuery: string,
  nodes: ReadonlyMap<string, SupplyChainCompanyInput>,
  byName: ReadonlyMap<string, ReadonlySet<string>>,
): string | null {
  const trimmed = vendorQuery.trim();
  if (!trimmed) return null;
  const candidateHost = cleanDomain(trimmed);
  if (candidateHost && nodes.has(candidateHost)) return candidateHost;

  const key = normalizeVendor(trimmed);
  if (!key) return candidateHost.includes(".") ? candidateHost : null;

  const aliasDomain = VENDOR_DOMAINS[key];
  if (aliasDomain) return aliasDomain;

  const exact = byName.get(key);
  if (exact && exact.size === 1) {
    return [...exact][0] ?? null;
  }

  return candidateHost.includes(".") ? candidateHost : null;
}

export function isResultBreached(result: BoomerResult | null, hasRecentFeedHack = false): boolean {
  if (hasRecentFeedHack) return true;
  if (!result) return false;
  if (result.confirmedIncident || result.autoCookedReason) return true;
  const sec = result.metrics.find((m) => m.key === "security");
  return Boolean(sec?.breachFloor);
}

export function buildSupplyChainGraph(
  companies: readonly SupplyChainCompanyInput[],
  edges: readonly SupplyChainEdgeInput[],
): SupplyChainGraph {
  const nodes = new Map<string, SupplyChainCompanyInput>();
  const byName = new Map<string, Set<string>>();

  for (const company of companies) {
    const domain = cleanDomain(company.domain);
    if (!domain) continue;
    nodes.set(domain, {
      ...company,
      domain,
      cohorts: company.cohorts ?? [],
    });
    addNameMapping(byName, company.name, domain);
    const stem = domain.split(".")[0];
    if (stem) addNameMapping(byName, stem, domain);
  }

  const dependentsOf = new Map<string, Array<{ domain: string; purpose?: string }>>();
  const upstreamOf = new Map<string, Array<{ domain: string; purpose?: string }>>();
  const consumersWithEdges = new Set<string>();
  let verifiedVendorEdges = 0;

  for (const entry of edges) {
    const consumerDomain = cleanDomain(entry.consumerDomain);
    if (!consumerDomain) continue;
    const seenVendors = new Set<string>();

    for (const vendor of entry.vendors) {
      const keySource = vendor.key || vendor.name;
      if (!keySource || vendor.name.length > 80) continue;
      const key = normalizeVendor(keySource);
      if (!key) continue;

      const exact = byName.get(key);
      const vendorDomain =
        VENDOR_DOMAINS[key] ?? (exact?.size === 1 ? ([...exact][0] ?? null) : null);
      if (!vendorDomain || vendorDomain === consumerDomain || seenVendors.has(vendorDomain)) {
        continue;
      }
      seenVendors.add(vendorDomain);
      verifiedVendorEdges += 1;
      consumersWithEdges.add(consumerDomain);

      if (!nodes.has(vendorDomain)) {
        nodes.set(vendorDomain, {
          domain: vendorDomain,
          name: vendor.name.trim() || vendorDomain,
          logo: null,
          score: null,
          incomplete: true,
          breached: false,
          cohorts: [],
        });
        addNameMapping(byName, vendor.name, vendorDomain);
      }

      const depList = dependentsOf.get(vendorDomain) ?? [];
      depList.push({
        domain: consumerDomain,
        ...(vendor.purpose ? { purpose: vendor.purpose } : {}),
      });
      dependentsOf.set(vendorDomain, depList);

      const upList = upstreamOf.get(consumerDomain) ?? [];
      upList.push({
        domain: vendorDomain,
        ...(vendor.purpose ? { purpose: vendor.purpose } : {}),
      });
      upstreamOf.set(consumerDomain, upList);
    }
  }

  return {
    nodes,
    byName,
    dependentsOf,
    upstreamOf,
    companiesWithLists: consumersWithEdges.size,
    verifiedVendorEdges,
    indexedCompanies: companies.length,
  };
}

export function computeBlastRadius(
  graph: SupplyChainGraph,
  rawVendor: string,
  maxDepth = 4,
): SupplyChainBlastRadius | null {
  const rootDomain = resolveVendorToDomain(rawVendor, graph.nodes, graph.byName);
  if (!rootDomain) return null;
  const rootNode = graph.nodes.get(rootDomain);
  if (!rootNode) return null;

  const clampedMaxDepth = Math.max(1, Math.min(6, Math.round(maxDepth)));
  const visited = new Set<string>([rootDomain]);
  const hopsMap = new Map<number, BlastRadiusHop["companies"]>();
  const cohortCounts = new Map<string, number>();

  let frontier: string[] = [rootDomain];
  for (let hop = 1; hop <= clampedMaxDepth && frontier.length > 0; hop += 1) {
    const nextFrontier: string[] = [];
    const hopCompanies: BlastRadiusHop["companies"] = [];

    for (const parentDomain of frontier) {
      const parentName = graph.nodes.get(parentDomain)?.name ?? parentDomain;
      const children = graph.dependentsOf.get(parentDomain) ?? [];
      for (const child of children) {
        if (visited.has(child.domain)) continue;
        visited.add(child.domain);
        const childNode = graph.nodes.get(child.domain);
        if (!childNode) continue;

        hopCompanies.push({
          domain: childNode.domain,
          name: childNode.name,
          score: childNode.incomplete ? null : childNode.score,
          viaDomain: parentDomain,
          viaName: parentName,
          ...(child.purpose ? { purpose: child.purpose } : {}),
        });
        for (const cohort of childNode.cohorts ?? []) {
          cohortCounts.set(cohort, (cohortCounts.get(cohort) ?? 0) + 1);
        }
        nextFrontier.push(child.domain);
      }
    }

    if (hopCompanies.length > 0) {
      hopCompanies.sort(
        (a, b) =>
          (b.score ?? -1) - (a.score ?? -1) ||
          a.name.localeCompare(b.name) ||
          a.domain.localeCompare(b.domain),
      );
      hopsMap.set(hop, hopCompanies);
    }
    frontier = nextFrontier;
  }

  const hops: BlastRadiusHop[] = [...hopsMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([hop, companies]) => ({
      hop,
      count: companies.length,
      companies,
    }));

  const directCount = hops.find((h) => h.hop === 1)?.count ?? 0;
  const transitiveCount = hops.filter((h) => h.hop >= 2).reduce((sum, h) => sum + h.count, 0);
  const totalAffected = directCount + transitiveCount;
  const maxHop = hops.length ? hops[hops.length - 1]!.hop : 0;

  const downstreamVendors = (graph.upstreamOf.get(rootDomain) ?? [])
    .map((edge) => {
      const node = graph.nodes.get(edge.domain);
      if (!node) return null;
      return {
        domain: node.domain,
        name: node.name,
        score: node.incomplete ? null : node.score,
        breached: node.breached,
        ...(edge.purpose ? { purpose: edge.purpose } : {}),
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null)
    .sort(
      (a, b) =>
        Number(b.breached) - Number(a.breached) ||
        (b.score ?? -1) - (a.score ?? -1) ||
        a.name.localeCompare(b.name),
    );

  const impactedCohorts = [...cohortCounts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  return {
    root: {
      domain: rootNode.domain,
      name: rootNode.name,
      score: rootNode.incomplete ? null : rootNode.score,
      breached: rootNode.breached,
    },
    totalAffected,
    directCount,
    transitiveCount,
    maxHop,
    hops,
    downstreamVendors,
    impactedCohorts,
  };
}

export function buildSupplyChainOverview(
  companies: readonly SupplyChainCompanyInput[],
  edges: readonly SupplyChainEdgeInput[],
  nowIso: string,
  focusVendor?: string,
): { overview: SupplyChainOverview; focusBlastRadius: SupplyChainBlastRadius | null } {
  const graph = buildSupplyChainGraph(companies, edges);
  const hubEntries: Array<{ hub: SupplyChainHubVendor; radius: SupplyChainBlastRadius }> = [];
  const denominator = Math.max(1, graph.companiesWithLists);

  for (const [vendorDomain, directDeps] of graph.dependentsOf.entries()) {
    if (!directDeps.length) continue;
    const radius = computeBlastRadius(graph, vendorDomain, 4);
    if (!radius || radius.totalAffected === 0) continue;

    const directCompanies = radius.hops.find((h) => h.hop === 1)?.companies ?? [];
    hubEntries.push({
      radius,
      hub: {
        domain: radius.root.domain,
        name: radius.root.name,
        score: radius.root.score,
        breached: radius.root.breached,
        dependentCount: radius.totalAffected,
        directDependents: radius.directCount,
        transitiveDependents: radius.transitiveCount,
        concentrationShare: Math.round((radius.directCount / denominator) * 1000) / 10,
        sampleDependents: directCompanies.slice(0, 5).map((c) => ({
          domain: c.domain,
          name: c.name,
          score: c.score,
        })),
      },
    });
  }

  hubEntries.sort(
    (a, b) =>
      b.hub.dependentCount - a.hub.dependentCount ||
      b.hub.directDependents - a.hub.directDependents ||
      a.hub.domain.localeCompare(b.hub.domain),
  );

  const topHubs = hubEntries.slice(0, 12).map((e) => e.hub);
  const recentShockwaves = hubEntries
    .filter((e) => e.hub.breached)
    .slice(0, 4)
    .map((e) => e.radius);

  const searchableVendors = hubEntries.map((e) => ({
    domain: e.hub.domain,
    name: e.hub.name,
    dependentCount: e.hub.dependentCount,
  }));

  const requestedRadius = focusVendor ? computeBlastRadius(graph, focusVendor, 4) : null;
  const focusBlastRadius = requestedRadius ?? recentShockwaves[0] ?? hubEntries[0]?.radius ?? null;

  return {
    overview: {
      indexedCompanies: graph.indexedCompanies,
      companiesWithLists: graph.companiesWithLists,
      verifiedVendorEdges: graph.verifiedVendorEdges,
      topHubs,
      recentShockwaves,
      searchableVendors,
      generatedAt: nowIso,
    },
    focusBlastRadius,
  };
}
