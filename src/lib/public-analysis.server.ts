import { publicReadPool } from "./public-read-pool.server";
import { readAnalysisHistory } from "./history.server";
import { ALL_INDUSTRIES } from "./industry-stats";
import { readAnalysisInputs, readAnalysisRanks, readLeaderboard } from "./leaderboard.server";
import {
  analysisCsv,
  analysisInput,
  analysisPage,
  analysisRow,
  compareAnalysis,
  historyInput,
  selectAnalysis,
  type AnalysisQuery,
  type AnalysisRow,
  type AnalysisSnapshot,
} from "./public-analysis";
import { MAX_CSV_ROWS, MAX_JSON_ROWS, MAX_MCP_ROWS } from "./analysis-options";
import {
  analysisDigest,
  readProjection,
  type VerifiedSnapshot,
} from "./analysis-projection.server";
import {
  PublicReadCache,
  publicReadHeaders,
  recordVerifiedProjection,
} from "./public-read-cache.server";
import { PUBLIC_CORS_HEADERS } from "./trust-policy";

const snapshots = new PublicReadCache<VerifiedSnapshot>({
  bucket: "analysis",
  scope: "leaderboard",
  ttlMs: 30_000,
  // A previous projection is only a candidate for a database comparison.
  // It must never be served after expiry when either source fails.
  compareMs: 5 * 60_000,
  aheadMs: 10_000,
  maxEntries: 1,
  cacheable: (data) => Array.isArray(data.rows) && !data.rows.some((r) => r.review === "unknown"),
});

export async function readAnalysisSnapshot(
  previous?: VerifiedSnapshot | null,
): Promise<VerifiedSnapshot> {
  const now = Date.now();
  const asOf = new Date(now).toISOString();
  // A cold worker checks the saved copy in parallel with both live inputs.
  // Never use it to mask a failed rank scan, incomplete feed or changed row.
  const [check, candidate] = await Promise.all([
    readAnalysisInputs(now),
    previous === undefined ? readProjection().catch(() => null) : previous,
  ]);
  if (check.revision && check.revision === candidate?.revision) {
    if (previous === undefined) recordVerifiedProjection(now);
    return { ...candidate, asOf };
  }
  const inputs = await readAnalysisRanks(check);
  const rows: AnalysisRow[] = [];
  const board = await readLeaderboard(ALL_INDUSTRIES, Number.MAX_SAFE_INTEGER, "most", {
    inputs,
    collect(row, result) {
      rows.push(analysisRow(row, result));
    },
  });
  // The same content must have the same token on different workers. Exclude
  // the wall clock from the fingerprint, include the method, flags and sources.
  rows.sort(compareAnalysis);
  const snapshot = await analysisDigest(rows);
  return {
    snapshot,
    asOf,
    rows,
    revision: inputs.revision,
    totalRanks: board.mostCooked[0]?.rankPool?.totalRanks ?? 0,
  };
}

const selections = new WeakMap<AnalysisSnapshot, Map<string, ReturnType<typeof selectAnalysis>>>();
function select(dataset: AnalysisSnapshot, query: AnalysisQuery) {
  if (query.domains) return selectAnalysis(dataset, query);
  const byFilter = selections.get(dataset) ?? new Map<string, ReturnType<typeof selectAnalysis>>();
  const { industry, cohort, review, sort } = query;
  const key = JSON.stringify([industry, cohort, review, sort]);
  const hit = byFilter.get(key);
  if (hit) return hit;
  const selection = selectAnalysis(dataset, query);
  if (byFilter.size >= 64) byFilter.delete(byFilter.keys().next().value!);
  byFilter.set(key, selection);
  selections.set(dataset, byFilter);
  return selection;
}

const invalid = (message: string) => ({ ok: false, code: "invalid_params", message }) as const;
const unavailable = () =>
  ({
    ok: false,
    code: "service_unavailable",
    message: "Saved analysis is temporarily unavailable. Retry shortly.",
  }) as const;

const inputs = {
  json: analysisInput(MAX_JSON_ROWS, 50),
  csv: analysisInput(MAX_CSV_ROWS, MAX_CSV_ROWS),
  mcp: analysisInput(MAX_MCP_ROWS, 10),
};

export async function analyzeCompanies(args: unknown, format: keyof typeof inputs = "mcp") {
  const parsed = inputs[format].safeParse(args);
  if (!parsed.success)
    return invalid(
      "Check domains, filters, limit, offset and snapshot against the analysis reference.",
    );
  try {
    const dataset = await snapshots.read("current", (previous) =>
      publicReadPool.run(() => readAnalysisSnapshot(previous)),
    );
    const query = parsed.data;
    if (query.snapshot && query.snapshot !== dataset.snapshot) {
      return {
        ok: false,
        code: "snapshot_changed",
        message: "The ranking changed. Restart at offset 0 without a snapshot.",
      } as const;
    }
    return analysisPage(dataset, query, select(dataset, query));
  } catch {
    return unavailable();
  }
}

export async function getCompanyHistory(args: unknown) {
  const parsed = historyInput.safeParse(args);
  if (!parsed.success)
    return invalid(
      "Supply a domain, an optional limit from 1 to 365 and an optional UTC date before (YYYY-MM-DD).",
    );
  const { domain, limit, before } = parsed.data;
  try {
    const history = await readAnalysisHistory(domain);
    if (!history)
      return {
        ok: false,
        code: "not_found",
        message: "No saved report for this domain.",
        domain,
      } as const;
    const { canonicalDomain, points, annotations } = history;
    const filtered = before ? points.filter((p) => p.date < before) : points;
    const page = filtered.slice(-limit);
    const methods = new Set(page.map((p) => p.methodVersion));
    return {
      ok: true as const,
      domain,
      canonicalDomain,
      paidCreditsUsed: 0,
      scoreBasis: "raw",
      count: page.length,
      total: points.length,
      nextBefore: filtered.length > limit ? page[0]!.date : null,
      points: page.map(({ date, score, methodVersion, restated }) => ({
        date,
        rawScore: score,
        methodVersion,
        restated,
      })),
      annotations: annotations
        .filter((a) => methods.has(a.key))
        .map(({ key, effectiveAt, title, description }) => ({
          key,
          effectiveAt,
          title,
          description,
        })),
    };
  } catch {
    return unavailable();
  }
}

const headers = { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" };
function json(data: Awaited<ReturnType<typeof analyzeCompanies | typeof getCompanyHistory>>) {
  const status = data.ok
    ? 200
    : data.code === "invalid_params"
      ? 400
      : data.code === "not_found"
        ? 404
        : data.code === "snapshot_changed"
          ? 409
          : 503;
  return Response.json(data, { status, headers: { ...headers, ...publicReadHeaders() } });
}

/** REST query parameters are strings. Only the HTTP layer converts them. */
function parseParams(params: URLSearchParams) {
  if (params.size > 10) return null;
  const args: Record<string, unknown> = Object.create(null);
  for (const [key, value] of params) {
    if (params.getAll(key).length !== 1) return null;
    if (key === "view") continue;
    if (key === "limit" || key === "offset") {
      if (!/^(0|[1-9]\d*)$/.test(value)) return null;
      args[key] = Number(value);
    } else if (key === "domains") args[key] = value.split(",");
    else args[key] = value;
  }
  return args;
}

// Cache only the single complete, unfiltered file for the current snapshot.
let completeCsv: { snapshot: string; csv: string } | undefined;
function csvFor(page: ReturnType<typeof analysisPage>) {
  if (
    page.filters.domains ||
    page.filters.industry !== "all" ||
    page.filters.cohort ||
    page.filters.review !== "all" ||
    page.sort !== "rank" ||
    page.offset ||
    page.nextOffset !== null
  )
    return analysisCsv(page);
  if (completeCsv?.snapshot !== page.snapshot) {
    completeCsv = { snapshot: page.snapshot, csv: analysisCsv(page) };
  }
  return completeCsv.csv;
}

export async function analysisResponse(url: URL) {
  const args = parseParams(url.searchParams);
  if (!args)
    return json(invalid("Use each parameter once and supply whole numbers for limit and offset."));
  const format = args["format"] ?? "json";
  delete args["format"];
  if (format !== "csv" && format !== "json") return json(invalid("Choose json or csv."));
  const response = await analyzeCompanies(args, format);
  if (!response.ok || format === "json") return json(response);
  return new Response(csvFor(response), {
    headers: {
      ...headers,
      ...publicReadHeaders(),
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition":
        'attachment; filename="boomer-index-' + response.methodVersion + '.csv"',
      "Access-Control-Expose-Headers": "X-Boomer-Snapshot, X-Total-Count, X-Next-Offset",
      "X-Boomer-Snapshot": response.snapshot,
      "X-Total-Count": String(response.total),
      ...(response.nextOffset === null ? {} : { "X-Next-Offset": String(response.nextOffset) }),
    },
  });
}

export async function historyResponse(url: URL) {
  return json(await getCompanyHistory(parseParams(url.searchParams)));
}
