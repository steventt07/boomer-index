import { canReuseMethod } from "./history";
import { compareRankedScores, placesByScore } from "./ranking";
// AI Labs & YC Companies cohorts (rank, company, domain, meta).
// Public reference lists used only to decide which real companies to look up and rank.
// No scores live here: every score comes from a real lookup of public signals.

export type CohortKey = "ai-labs" | "yc";

export type CohortCompany = {
  rank: number;
  company: string;
  domain: string;
  meta: string;
};

export type CohortLookup = {
  domain: string;
  name: string | null;
  logo: string | null;
  score: number | null;
  rawScore?: number | null;
  unranked?: boolean;
  incomplete: boolean | null;
  scored_at: string | null;
  method_version?: string | null;
  control_filing?: string | null;
};

export type CohortQueueEntry = {
  domain: string;
  status: string;
};

export type CohortStatus = "scored" | "incomplete" | "queued" | "failed" | "pending";

export type CohortRow = {
  rank: number;
  company: string;
  domain: string;
  meta: string;
  status: CohortStatus;
  name: string;
  logo: string | null;
  score: number | null;
  rawScore?: number | null;
  unranked?: boolean;
  scoredAt: string | null;
  limitedEvidence?: boolean;
};

export type CohortCoverage = {
  total: number;
  scored: number;
  incomplete: number;
  queued: number;
  failed: number;
  pending: number;
};

export type CohortSort = "freshest" | "cooked" | "featured";

export type CohortData = {
  key: CohortKey;
  title: string;
  description: string;
  coverage: CohortCoverage;
  averageScore: number | null;
  rows: CohortRow[];
};

export const AI_LABS: readonly CohortCompany[] = [
  { rank: 1, company: "OpenAI", domain: "openai.com", meta: "Frontier" },
  { rank: 2, company: "Anthropic", domain: "anthropic.com", meta: "Frontier" },
  { rank: 3, company: "Google DeepMind", domain: "deepmind.google", meta: "Frontier" },
  { rank: 4, company: "xAI", domain: "x.ai", meta: "Frontier" },
  { rank: 5, company: "Mistral AI", domain: "mistral.ai", meta: "Frontier · Open-Weight" },
  { rank: 6, company: "DeepSeek", domain: "deepseek.com", meta: "Frontier · Open-Weight" },
  { rank: 7, company: "Cohere", domain: "cohere.com", meta: "Enterprise LLM" },
  { rank: 8, company: "Safe Superintelligence", domain: "ssi.inc", meta: "Frontier" },
  { rank: 9, company: "Thinking Machines Lab", domain: "thinkingmachines.ai", meta: "Frontier" },
  { rank: 10, company: "Perplexity", domain: "perplexity.ai", meta: "AI Search" },
  { rank: 11, company: "Hugging Face", domain: "huggingface.co", meta: "Open-Weight Hub" },
  { rank: 12, company: "Cursor", domain: "cursor.com", meta: "AI Coding" },
  { rank: 13, company: "Cognition", domain: "cognition.com", meta: "AI Coding" },
  { rank: 14, company: "Poolside", domain: "poolside.ai", meta: "AI Coding" },
  { rank: 15, company: "ElevenLabs", domain: "elevenlabs.io", meta: "Voice & Audio" },
  { rank: 16, company: "Suno", domain: "suno.com", meta: "Audio & Music" },
  { rank: 17, company: "Runway", domain: "runwayml.com", meta: "Video" },
  { rank: 18, company: "Luma AI", domain: "lumalabs.ai", meta: "Video & 3D" },
  { rank: 19, company: "Pika", domain: "pika.art", meta: "Video" },
  { rank: 20, company: "Midjourney", domain: "midjourney.com", meta: "Image" },
  { rank: 21, company: "Black Forest Labs", domain: "bfl.ai", meta: "Image · Open-Weight" },
  { rank: 22, company: "Ideogram", domain: "ideogram.ai", meta: "Image" },
  { rank: 23, company: "Stability AI", domain: "stability.ai", meta: "Image · Open-Weight" },
  { rank: 24, company: "Together AI", domain: "together.ai", meta: "Inference & Training" },
  { rank: 25, company: "Groq", domain: "groq.com", meta: "Inference" },
  { rank: 26, company: "Fireworks AI", domain: "fireworks.ai", meta: "Inference" },
  { rank: 27, company: "Cerebras", domain: "cerebras.ai", meta: "Hardware & Inference" },
  { rank: 28, company: "Scale AI", domain: "scale.com", meta: "Data & Eval" },
  { rank: 29, company: "Character.AI", domain: "character.ai", meta: "Consumer AI" },
  { rank: 30, company: "Inflection AI", domain: "inflection.ai", meta: "Enterprise AI" },
  { rank: 31, company: "AI21 Labs", domain: "ai21.com", meta: "Enterprise LLM" },
  { rank: 32, company: "Writer", domain: "writer.com", meta: "Enterprise LLM" },
  { rank: 33, company: "Allen Institute for AI", domain: "allenai.org", meta: "Open Research" },
  { rank: 34, company: "Aleph Alpha", domain: "aleph-alpha.com", meta: "Sovereign AI" },
  { rank: 35, company: "Replicate", domain: "replicate.com", meta: "Model Hosting" },
  { rank: 36, company: "Modal", domain: "modal.com", meta: "AI Infrastructure" },
  { rank: 37, company: "Weights & Biases", domain: "wandb.ai", meta: "ML Platform" },
  { rank: 38, company: "Harvey", domain: "harvey.ai", meta: "Legal AI" },
  { rank: 39, company: "Sierra", domain: "sierra.ai", meta: "AI Agents" },
  { rank: 40, company: "Glean", domain: "glean.com", meta: "Enterprise Search" },
];

export const YC_COMPANIES: readonly CohortCompany[] = [
  { rank: 1, company: "Stripe", domain: "stripe.com", meta: "S09" },
  { rank: 2, company: "Airbnb", domain: "airbnb.com", meta: "W09" },
  { rank: 3, company: "Coinbase", domain: "coinbase.com", meta: "S12" },
  { rank: 4, company: "DoorDash", domain: "doordash.com", meta: "S13" },
  { rank: 5, company: "Instacart", domain: "instacart.com", meta: "S12" },
  { rank: 6, company: "Dropbox", domain: "dropbox.com", meta: "S07" },
  { rank: 7, company: "Reddit", domain: "reddit.com", meta: "S05" },
  { rank: 8, company: "GitLab", domain: "gitlab.com", meta: "W15" },
  { rank: 9, company: "Scale AI", domain: "scale.com", meta: "S16" },
  { rank: 10, company: "Rippling", domain: "rippling.com", meta: "W17" },
  { rank: 11, company: "Deel", domain: "deel.com", meta: "W19" },
  { rank: 12, company: "Gusto", domain: "gusto.com", meta: "W12" },
  { rank: 13, company: "Faire", domain: "faire.com", meta: "W17" },
  { rank: 14, company: "Brex", domain: "brex.com", meta: "W17" },
  { rank: 15, company: "Zapier", domain: "zapier.com", meta: "S12" },
  { rank: 16, company: "Webflow", domain: "webflow.com", meta: "S13" },
  { rank: 17, company: "Fivetran", domain: "fivetran.com", meta: "W13" },
  { rank: 18, company: "Benchling", domain: "benchling.com", meta: "S12" },
  { rank: 19, company: "Amplitude", domain: "amplitude.com", meta: "W12" },
  { rank: 20, company: "PagerDuty", domain: "pagerduty.com", meta: "S10" },
  { rank: 21, company: "Mixpanel", domain: "mixpanel.com", meta: "S09" },
  { rank: 22, company: "Docker", domain: "docker.com", meta: "S10" },
  { rank: 23, company: "Algolia", domain: "algolia.com", meta: "W14" },
  { rank: 24, company: "Checkr", domain: "checkr.com", meta: "S14" },
  { rank: 25, company: "Flexport", domain: "flexport.com", meta: "W14" },
  { rank: 26, company: "ShipBob", domain: "shipbob.com", meta: "S14" },
  { rank: 27, company: "Razorpay", domain: "razorpay.com", meta: "W15" },
  { rank: 28, company: "Groww", domain: "groww.in", meta: "W18" },
  { rank: 29, company: "Rappi", domain: "rappi.com", meta: "W16" },
  { rank: 30, company: "Whatnot", domain: "whatnot.com", meta: "W20" },
  { rank: 31, company: "Zepto", domain: "zeptonow.com", meta: "W21" },
  { rank: 32, company: "Retool", domain: "retool.com", meta: "W17" },
  { rank: 33, company: "Vanta", domain: "vanta.com", meta: "W18" },
  { rank: 34, company: "Replit", domain: "replit.com", meta: "W18" },
  { rank: 35, company: "Supabase", domain: "supabase.com", meta: "S20" },
  { rank: 36, company: "PostHog", domain: "posthog.com", meta: "W20" },
  { rank: 37, company: "Ashby", domain: "ashbyhq.com", meta: "W19" },
  { rank: 38, company: "Airbyte", domain: "airbyte.com", meta: "W20" },
  { rank: 39, company: "Ironclad", domain: "ironcladapp.com", meta: "S15" },
  { rank: 40, company: "Flock Safety", domain: "flocksafety.com", meta: "S17" },
  { rank: 41, company: "Podium", domain: "podium.com", meta: "W16" },
  { rank: 42, company: "EquipmentShare", domain: "equipmentshare.com", meta: "W15" },
  { rank: 43, company: "Meesho", domain: "meesho.com", meta: "S16" },
  { rank: 44, company: "GOAT Group", domain: "goatgroup.com", meta: "W11" },
  { rank: 45, company: "GrubMarket", domain: "grubmarket.com", meta: "W15" },
  { rank: 46, company: "Ginkgo Bioworks", domain: "ginkgobioworks.com", meta: "S14" },
  { rank: 47, company: "Oklo", domain: "oklo.com", meta: "S14" },
  { rank: 48, company: "Rigetti Computing", domain: "rigetti.com", meta: "S14" },
  { rank: 49, company: "Segment", domain: "segment.com", meta: "S11" },
  { rank: 50, company: "OpenSea", domain: "opensea.io", meta: "W18" },
  { rank: 51, company: "Replicate", domain: "replicate.com", meta: "W20" },
  { rank: 52, company: "Mintlify", domain: "mintlify.com", meta: "W22" },
  { rank: 53, company: "Firecrawl", domain: "firecrawl.dev", meta: "S22" },
  { rank: 54, company: "Resend", domain: "resend.com", meta: "W23" },
  { rank: 55, company: "Trigger.dev", domain: "trigger.dev", meta: "W23" },
  { rank: 56, company: "Langfuse", domain: "langfuse.com", meta: "W23" },
  { rank: 57, company: "Helicone", domain: "helicone.ai", meta: "W23" },
];

export const COHORTS: Record<
  CohortKey,
  {
    key: CohortKey;
    title: string;
    description: string;
    companies: readonly CohortCompany[];
  }
> = {
  "ai-labs": {
    key: "ai-labs",
    title: "AI Labs",
    description:
      "Frontier model labs, inference clouds, and AI-native engineering companies scored with the same public signals.",
    companies: AI_LABS,
  },
  yc: {
    key: "yc",
    title: "YC Companies",
    description:
      "Notable Y Combinator alumni from S05 through W23, ranked from freshest stacks to most cooked.",
    companies: YC_COMPANIES,
  },
};

export function buildCohortRows(
  companies: readonly CohortCompany[],
  lookups: readonly CohortLookup[],
  queue: readonly CohortQueueEntry[],
): CohortRow[] {
  const lookupByDomain = new Map(lookups.map((row) => [row.domain, row]));
  const statusByDomain = new Map(queue.map((row) => [row.domain, row.status]));

  return [...companies]
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => {
      const lookup = lookupByDomain.get(entry.domain);
      const complete =
        lookup?.incomplete === false &&
        typeof lookup.score === "number" &&
        Number.isFinite(lookup.score);
      const queued = statusByDomain.get(entry.domain);
      const status: CohortStatus = lookup
        ? complete
          ? "scored"
          : "incomplete"
        : queued === "queued" || queued === "running"
          ? "queued"
          : queued === "failed"
            ? "failed"
            : "pending";

      return {
        rank: entry.rank,
        company: entry.company,
        domain: entry.domain,
        meta: entry.meta,
        status,
        name: lookup?.name || entry.company,
        logo: lookup?.logo ?? null,
        score: complete ? lookup!.score : null,
        ...(complete && lookup?.rawScore != null ? { rawScore: lookup.rawScore } : {}),
        scoredAt: lookup?.scored_at ?? null,
        ...(lookup?.unranked ? { unranked: true } : {}),
        ...(lookup?.control_filing ? { limitedEvidence: true } : {}),
      };
    });
}

export function cohortCoverage(rows: readonly CohortRow[]): CohortCoverage {
  const coverage: CohortCoverage = {
    total: rows.length,
    scored: 0,
    incomplete: 0,
    queued: 0,
    failed: 0,
    pending: 0,
  };
  for (const row of rows) coverage[row.status] += 1;
  return coverage;
}

export function cohortAverageScore(rows: readonly CohortRow[]): number | null {
  const scores = rows
    .filter((row) => row.status === "scored" && typeof row.score === "number")
    .map((row) => row.score!);
  if (!scores.length) return null;
  return Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);
}

export function cohortToQueue(rows: readonly CohortRow[]): string[] {
  return rows
    .filter((row) => row.status === "pending")
    .sort((a, b) => a.rank - b.rank)
    .map((row) => row.domain);
}

/**
 * Domains whose saved lookup was produced under an older (or unversioned) methodology
 * and that are not already queued, running, or failed in `score_queue`.
 */
export function cohortStaleToRequeue(
  companies: readonly CohortCompany[],
  lookups: readonly CohortLookup[],
  queue: readonly CohortQueueEntry[],
  currentMethodVersion: string,
): string[] {
  const lookupByDomain = new Map(lookups.map((row) => [row.domain, row]));
  const statusByDomain = new Map(queue.map((row) => [row.domain, row.status]));

  return [...companies]
    .sort((a, b) => a.rank - b.rank)
    .filter((company) => {
      const lookup = lookupByDomain.get(company.domain);
      if (!lookup || canReuseMethod(lookup.method_version, currentMethodVersion)) return false;
      const queued = statusByDomain.get(company.domain);
      return queued !== "queued" && queued !== "running" && queued !== "failed";
    })
    .map((company) => company.domain);
}

/** Keep ranks stable across text searches, score bands and the "show all" control.
 * Featured order is the source list, independent of the score. */
export function cohortRanks(rows: readonly CohortRow[], sort: CohortSort) {
  if (sort === "featured") return new Map(rows.map((row) => [row.domain, row.rank]));
  const ranked = rows.filter(
    (row) => row.status === "scored" && !row.unranked && row.score !== null,
  );
  const places = placesByScore(
    ranked.map((row) => row.score),
    sort === "freshest" ? "asc" : "desc",
  );
  const ranks = new Map<string, number>();
  for (const row of ranked) {
    const place = places.get(row.score!);
    if (place) ranks.set(row.domain, place.rank);
  }
  return ranks;
}

export function filterAndSortCohort(
  rows: readonly CohortRow[],
  query: string,
  sort: CohortSort,
  ranks = cohortRanks(rows, sort),
): CohortRow[] {
  const needle = query.trim().toLowerCase();
  const rankNeedle = needle.startsWith("#") ? needle.slice(1) : needle;
  const filtered = needle
    ? rows.filter(
        (row) =>
          row.company.toLowerCase().includes(needle) ||
          row.name.toLowerCase().includes(needle) ||
          row.domain.toLowerCase().includes(needle) ||
          row.meta.toLowerCase().includes(needle) ||
          (/^\d+$/.test(rankNeedle) && String(ranks.get(row.domain)) === rankNeedle),
      )
    : [...rows];

  const byFeatured = (a: CohortRow, b: CohortRow) => a.rank - b.rank;
  if (sort === "featured") return filtered.sort(byFeatured);

  return filtered.sort((a, b) => {
    const aScored = a.score !== null;
    const bScored = b.score !== null;
    if (aScored !== bScored) return aScored ? -1 : 1;
    const difference = sort === "freshest" ? compareRankedScores(a, b) : compareRankedScores(b, a);
    return difference || a.rank - b.rank;
  });
}
