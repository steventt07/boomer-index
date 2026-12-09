import { companyCohortBadges } from "./company-badges";
import type { BoomerResult } from "./scoring";
import { flagVendorFromResult } from "./subprocessors";
import {
  buildSupplyChainGraph,
  buildSupplyChainOverview,
  computeBlastRadius,
  isResultBreached,
  type SupplyChainBlastRadius,
  type SupplyChainCompanyInput,
  type SupplyChainEdgeInput,
  type SupplyChainGraph,
  type SupplyChainOverview,
} from "./supply-chain";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

const CACHE_TTL_MS = 60_000;
const PAGE_SIZE = 1000;

let cachedGraph: {
  graph: SupplyChainGraph;
  builtAt: number;
  companies: SupplyChainCompanyInput[];
  edges: SupplyChainEdgeInput[];
} | null = null;
let inFlightGraph: Promise<{
  graph: SupplyChainGraph;
  companies: SupplyChainCompanyInput[];
  edges: SupplyChainEdgeInput[];
} | null> | null = null;

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseSavedResult(value: unknown): BoomerResult | null {
  const row = asObject(value);
  if (!row || typeof row["incomplete"] !== "boolean" || !Array.isArray(row["metrics"])) {
    return null;
  }
  return value as BoomerResult;
}

function cohortShortLabels(domain: string): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const badge of companyCohortBadges(domain)) {
    const label = badge.cohort === "YC" ? "Y Combinator" : badge.cohort;
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

export async function loadSupplyChainInputsFromDb(
  db: AdminClient,
  now = Date.now(),
): Promise<{ companies: SupplyChainCompanyInput[]; edges: SupplyChainEdgeInput[] } | null> {
  const companies: SupplyChainCompanyInput[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await db
      .from("lookups")
      .select("domain, name, logo, score, incomplete, result")
      .order("domain")
      .range(from, from + PAGE_SIZE - 1);
    if (page.error) return null;
    for (const row of page.data ?? []) {
      const saved = parseSavedResult(row.result);
      const flagged = flagVendorFromResult(saved, now);
      companies.push({
        domain: row.domain,
        name: row.name?.trim() || row.domain,
        logo: row.logo ?? null,
        score: row.score ?? null,
        incomplete: Boolean(row.incomplete),
        breached: isResultBreached(saved, flagged.recentBreach),
        cohorts: cohortShortLabels(row.domain),
      });
    }
    if ((page.data?.length ?? 0) < PAGE_SIZE) break;
  }

  const edges: SupplyChainEdgeInput[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await db
      .from("subprocessor_lists")
      .select("domain, vendors")
      .eq("status", "found")
      .order("domain")
      .range(from, from + PAGE_SIZE - 1);
    if (page.error) return null;
    for (const row of page.data ?? []) {
      const rawVendors = Array.isArray(row.vendors) ? row.vendors : [];
      const vendors: SupplyChainEdgeInput["vendors"] = [];
      for (const v of rawVendors) {
        const obj = asObject(v);
        const name = typeof obj?.["name"] === "string" ? obj["name"].trim() : "";
        const key = typeof obj?.["key"] === "string" ? obj["key"].trim() : name;
        const purpose =
          typeof obj?.["purpose"] === "string" && obj["purpose"].trim()
            ? obj["purpose"].trim()
            : undefined;
        if (!name || !key) continue;
        vendors.push({
          name,
          key,
          ...(purpose ? { purpose } : {}),
        });
      }
      if (vendors.length > 0) {
        edges.push({ consumerDomain: row.domain, vendors });
      }
    }
    if ((page.data?.length ?? 0) < PAGE_SIZE) break;
  }

  return { companies, edges };
}

async function getSupplyChainSnapshot(now = Date.now()) {
  if (cachedGraph && now - cachedGraph.builtAt < CACHE_TTL_MS) {
    return cachedGraph;
  }
  if (!inFlightGraph) {
    inFlightGraph = (async () => {
      try {
        const db = await admin();
        const inputs = await loadSupplyChainInputsFromDb(db, now);
        if (!inputs) return null;
        const graph = buildSupplyChainGraph(inputs.companies, inputs.edges);
        const snapshot = {
          graph,
          companies: inputs.companies,
          edges: inputs.edges,
          builtAt: Date.now(),
        };
        cachedGraph = snapshot;
        return snapshot;
      } catch {
        return null;
      } finally {
        inFlightGraph = null;
      }
    })();
  }
  return await inFlightGraph;
}

export async function readSupplyChainOverview(
  focusVendor?: string,
  now = Date.now(),
): Promise<{ overview: SupplyChainOverview; focusBlastRadius: SupplyChainBlastRadius | null }> {
  const snapshot = await getSupplyChainSnapshot(now);
  const nowIso = new Date(now).toISOString();
  if (!snapshot) {
    return {
      overview: {
        indexedCompanies: 0,
        companiesWithLists: 0,
        verifiedVendorEdges: 0,
        topHubs: [],
        recentShockwaves: [],
        searchableVendors: [],
        generatedAt: nowIso,
      },
      focusBlastRadius: null,
    };
  }
  return buildSupplyChainOverview(snapshot.companies, snapshot.edges, nowIso, focusVendor);
}

export async function readVendorBlastRadius(
  rawVendor: string,
  maxHops = 4,
  now = Date.now(),
): Promise<SupplyChainBlastRadius | null> {
  const snapshot = await getSupplyChainSnapshot(now);
  if (!snapshot) return null;
  return computeBlastRadius(snapshot.graph, rawVendor, maxHops);
}
