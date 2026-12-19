// Zero-credit live multi-registry Public Signals verification.
// Combines free passive DoH DNS & security.txt checks with live public Agentic/OpenAPI/MCP
// directories and optional cached DB scorecard metadata. Never calls runLookup or context.dev.
import { fetchAgenticOfficialRecords } from "./agentic-registries.server";
import { getCachedCompanyLookup } from "./cached-reads.server";
import { runLiveHygieneAudit, type LiveHygieneAudit } from "./hygiene.server";
import { cookedLevel } from "./levels";
import { assessEvidence, type EvidenceAssessment } from "./public-metrics";
import { assessReviewPending, assessThinEvidence, REVIEW_PENDING_BADGE } from "./review-pending";
import { scoreAgentic, type AgenticOfficialRecords, type Metric } from "./scoring";
import { normalizePublicDomain } from "./trust-policy";

const PUBLIC_SIGNALS_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_PUBLIC_SIGNALS_CACHE = 500;

export type CachedScorecardSnapshot = {
  indexed: boolean;
  score: number | null;
  incomplete: boolean;
  verdict: string | null;
  reviewPending?: boolean;
  reviewPendingReasons?: string[];
  thinEvidence?: boolean;
  methodVersion: string | null;
  researchedAt: string | null;
  evidence: EvidenceAssessment | null;
};

export type LivePublicSignalsAudit = {
  domain: string;
  cached: boolean;
  checkedAt: string;
  passive: true;
  paidCreditsUsed: 0;
  hygiene: LiveHygieneAudit;
  agentic: {
    metric: Metric;
    records: AgenticOfficialRecords | null;
  };
  cachedSnapshot: CachedScorecardSnapshot;
  liveSourcesChecked: string[];
  liveSignalCount: number;
};

export type LivePublicSignalsResponse =
  | { ok: true; audit: LivePublicSignalsAudit }
  | { ok: false; code: "invalid_domain"; message: string };

type TimedEntry = {
  expiresAtMs: number;
  value: LivePublicSignalsAudit;
};

const publicSignalsCache = new Map<string, TimedEntry>();
const publicSignalsInFlight = new Map<string, Promise<LivePublicSignalsResponse>>();

function getCachedSignals(domain: string, nowMs: number): LivePublicSignalsAudit | null {
  const hit = publicSignalsCache.get(domain);
  if (!hit || hit.expiresAtMs <= nowMs) return null;
  publicSignalsCache.delete(domain);
  publicSignalsCache.set(domain, hit);
  return hit.value;
}

function setCachedSignals(domain: string, value: LivePublicSignalsAudit, nowMs: number): void {
  if (publicSignalsCache.has(domain)) {
    publicSignalsCache.delete(domain);
  } else if (publicSignalsCache.size >= MAX_PUBLIC_SIGNALS_CACHE) {
    const oldestKey = publicSignalsCache.keys().next().value;
    if (oldestKey) publicSignalsCache.delete(oldestKey);
  }
  publicSignalsCache.set(domain, {
    expiresAtMs: nowMs + PUBLIC_SIGNALS_CACHE_TTL_MS,
    value,
  });
}

export function clearLivePublicSignalsCacheForTest(): void {
  publicSignalsCache.clear();
  publicSignalsInFlight.clear();
}

export async function runLivePublicSignalsCheck(
  rawDomain: string,
  now = new Date(),
): Promise<LivePublicSignalsResponse> {
  const domain = normalizePublicDomain(rawDomain);
  if (!domain) {
    return {
      ok: false,
      code: "invalid_domain",
      message: "Enter a valid public domain, e.g. stripe.com.",
    };
  }

  const nowMs = now.getTime();
  const hit = getCachedSignals(domain, nowMs);
  if (hit) {
    return {
      ok: true,
      audit: {
        ...hit,
        cached: true,
      },
    };
  }

  const pending = publicSignalsInFlight.get(domain);
  if (pending) {
    return pending;
  }

  const job = (async (): Promise<LivePublicSignalsResponse> => {
    const [hygieneRes, agenticRecords, lookup] = await Promise.all([
      runLiveHygieneAudit(domain, now),
      fetchAgenticOfficialRecords(domain, nowMs).catch(() => null),
      getCachedCompanyLookup(domain).catch(() => null),
    ]);

    if (!hygieneRes.ok) {
      return hygieneRes;
    }

    const hygiene = hygieneRes.audit;
    const agenticMetric = scoreAgentic({}, agenticRecords, { domain });

    const cachedSnapshot: CachedScorecardSnapshot =
      lookup && lookup.ok
        ? (() => {
            const scored = !lookup.result.incomplete && lookup.result.score !== null;
            const review = scored
              ? assessReviewPending(lookup.result, nowMs)
              : { pending: false, reasons: [] };
            const thin = assessThinEvidence(lookup.result);
            return {
              indexed: true,
              score: scored ? lookup.result.score : null,
              incomplete: lookup.result.incomplete,
              verdict: scored
                ? review.pending
                  ? REVIEW_PENDING_BADGE
                  : cookedLevel(lookup.result.score!).name
                : null,
              reviewPending: review.pending,
              reviewPendingReasons: review.reasons,
              thinEvidence: thin.thin,
              methodVersion: lookup.result.methodVersion ?? null,
              researchedAt: lookup.result.researchedAt,
              evidence: assessEvidence(lookup.result),
            };
          })()
        : {
            indexed: false,
            score: null,
            incomplete: false,
            verdict: null,
            methodVersion: null,
            researchedAt: null,
            evidence: null,
          };

    const liveSourcesChecked = [
      "Cloudflare/Google DoH DNS",
      "RFC 9116 security.txt",
      ...(hygiene.records.postQuantumTls ? ["Cloudflare Radar Post-Quantum TLS"] : []),
      "Is Agentic (Vercel/Ora)",
      "Manufact MCP Catalog",
      "Official MCP Registry",
      "APIs.guru",
      "llms.txt",
    ];

    const audit: LivePublicSignalsAudit = {
      domain,
      cached: false,
      checkedAt: now.toISOString(),
      passive: true,
      paidCreditsUsed: 0,
      hygiene,
      agentic: {
        metric: agenticMetric,
        records: agenticRecords,
      },
      cachedSnapshot,
      liveSourcesChecked,
      liveSignalCount: hygiene.metric.signals.length + agenticMetric.signals.length,
    };

    if (!hygiene.metric.noData || !agenticMetric.noData || cachedSnapshot.indexed) {
      setCachedSignals(domain, audit, nowMs);
    }

    return { ok: true, audit };
  })().finally(() => {
    if (publicSignalsInFlight.get(domain) === job) {
      publicSignalsInFlight.delete(domain);
    }
  });

  publicSignalsInFlight.set(domain, job);
  return job;
}
