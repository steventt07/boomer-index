// AI Gateway summary of sourced security signals across scored Fortune 500 companies.
// Cached in ai_summaries by fingerprint over the allowed evidence, prompt and model revision.
import { createHash } from "node:crypto";
import { streamResponse } from "@lovable.dev/ai-gateway";
import { FORTUNE_500 } from "./fortune500";
import type { BoomerResult } from "./scoring";
import {
  collectSecuritySignals,
  sanitizeThemes,
  summaryFingerprint,
  type CompanySignals,
  type SecuritySummary,
  type SecuritySummaryState,
} from "./security-summary";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

const SUMMARY_ID = "fortune500-security";
const MODEL = "openai/gpt-6-astra";
const BATCH_SIZE = 200;

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function loadInput(supabase: AdminClient): Promise<CompanySignals[]> {
  const domains = FORTUNE_500.map((c) => c.domain);
  const batches: string[][] = [];
  for (let i = 0; i < domains.length; i += BATCH_SIZE)
    batches.push(domains.slice(i, i + BATCH_SIZE));
  const responses = await Promise.all(
    batches.map((batch) =>
      supabase
        .from("lookups")
        .select("result")
        .in("domain", batch)
        .eq("incomplete", false)
        .not("score", "is", null),
    ),
  );
  const results: BoomerResult[] = [];
  for (const { data, error } of responses) {
    if (error) {
      console.error("Summary input read failed", error);
      throw new Error("Saved results are unavailable right now.");
    }
    for (const row of data ?? []) results.push(row.result as unknown as BoomerResult);
  }
  return collectSecuritySignals(results);
}

async function readCache(supabase: AdminClient) {
  const { data, error } = await supabase
    .from("ai_summaries")
    .select("fingerprint, summary")
    .eq("id", SUMMARY_ID)
    .maybeSingle();
  if (error) throw new Error("Summary cache is unavailable. Retry shortly.");
  return data;
}

export async function readSecuritySummary(): Promise<SecuritySummaryState> {
  const supabase = await admin();
  const [input, cache] = await Promise.all([loadInput(supabase), readCache(supabase)]);
  return {
    summary: (cache?.summary as unknown as SecuritySummary) ?? null,
    stale: !cache || cache.fingerprint !== cacheKey(input),
    companyCount: input.length,
  };
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "themes"],
  properties: {
    headline: { type: "string" },
    themes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "summary", "sources"],
        properties: {
          title: { type: "string" },
          summary: { type: "string" },
          sources: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
} as const;

const INSTRUCTIONS = `You summarize public security signals for a site called Boomer Index.
Write 3 to 6 themes describing PATTERNS across the companies as a group (for example how common bug bounty programs, trust pages, certifications or disclosed incidents are).
Rules: use only the signals given; never invent facts or numbers you can't count from them. Do not single out, rank or shame any company, and do not name companies in a negative context. Tone: short, factual, a little playful. Each theme summary is 1-2 sentences.
Every theme must list in "sources" 1-6 source URLs copied exactly from the signals that support it. The headline is one sentence.`;

function cacheKey(input: CompanySignals[]) {
  return createHash("sha256")
    .update(JSON.stringify([MODEL, INSTRUCTIONS, SCHEMA, summaryFingerprint(input)]))
    .digest("hex");
}

let generation: Promise<SecuritySummaryState> | null = null;
export function generateSecuritySummary(): Promise<SecuritySummaryState> {
  if (generation) return generation;
  generation = generateOnce().finally(() => {
    generation = null;
  });
  return generation;
}

async function generateOnce(): Promise<SecuritySummaryState> {
  const { withLease } = await import("./feeds.server");
  const result = await withLease("security-summary", 180, async () => generateUnderLease());
  if (!result) throw new Error("A summary is being prepared. Check back shortly.");
  return result;
}

async function generateUnderLease(): Promise<SecuritySummaryState> {
  const supabase = await admin();
  const [input, cache] = await Promise.all([loadInput(supabase), readCache(supabase)]);
  const fingerprint = cacheKey(input);
  if (cache && cache.fingerprint === fingerprint) {
    return {
      summary: cache.summary as unknown as SecuritySummary,
      stale: false,
      companyCount: input.length,
    };
  }
  if (!input.length) return { summary: null, stale: false, companyCount: 0 };

  const allowed = new Set(input.flatMap((c) => c.signals.map((s) => s.sourceUrl)));
  const signalCount = input.reduce((n, c) => n + c.signals.length, 0);
  const lines = input
    .map(
      (c) =>
        `## ${c.company} (${c.domain})\n${c.signals.map((s) => `- ${s.text} [${s.sourceUrl}]`).join("\n")}`,
    )
    .join("\n\n");

  const stream = await streamResponse({
    model: MODEL,
    instructions: INSTRUCTIONS,
    input: `Security signals for ${input.length} scored Fortune 500 companies:\n\n${lines}`,
    text: {
      format: { type: "json_schema", name: "security_summary", schema: SCHEMA, strict: true },
    },
  });
  let text = "";
  for await (const event of stream) {
    if (event.type === "response.output_text.delta") text += event.delta;
  }

  let parsed: { headline?: unknown; themes?: unknown };
  try {
    parsed = JSON.parse(text);
  } catch {
    console.error("Summary JSON parse failed");
    throw new Error("The summary came back garbled. Try again later.");
  }
  const themes = sanitizeThemes(parsed.themes, allowed);
  if (!themes.length || typeof parsed.headline !== "string")
    throw new Error("The summary had no sourced points. Try again later.");

  const summary: SecuritySummary = {
    headline: parsed.headline.trim(),
    themes,
    companyCount: input.length,
    signalCount,
    generatedAt: new Date().toISOString(),
  };
  const { error: writeError } = await supabase.from("ai_summaries").upsert({
    id: SUMMARY_ID,
    fingerprint,
    summary: summary as never,
    created_at: summary.generatedAt,
  });
  if (writeError) throw new Error("The new summary could not be saved.");
  return { summary, stale: false, companyCount: input.length };
}
