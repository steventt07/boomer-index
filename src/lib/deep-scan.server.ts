import { streamResponse } from "@lovable.dev/ai-gateway";
import { findHibpBreachesForDomain } from "./daily-hacks.server";
import { readDomainFeedHacks } from "./feeds.server";
import { attachTrial } from "./scoring-trial.server";
import { CURRENT_METHOD_VERSION, BASELINE_METHOD_VERSION } from "./history";
import { industryStorage } from "./industry";
import { fetchGithubReleases, fetchOfficialRecords } from "./official-records.server";
import { extractStockTicker } from "./official-records";
import { fetchAgenticOfficialRecords } from "./agentic-registries.server";
import { fetchHygieneRecords } from "./hygiene.server";
import { fetchSecurityOfficialRecords } from "./security-registries.server";
import { readSubprocessorBreachesForScoring } from "./subprocessor-breaches.server";
import { readSubprocessors, refreshSubprocessors } from "./subprocessors.server";
import {
  buildScore,
  filterNews,
  isUrl,
  type AgenticOfficialRecords,
  type BoomerResult,
  type NewsArticle,
} from "./scoring";
import {
  pickBrandLogo,
  post,
  retrieveBrand,
  runDeepNewsSearch,
  runUltraResearch,
  type UltraResearchData,
} from "./boomer.server";
import {
  buildPreviewDossier,
  computeFixPlaybook,
  sanitizeDeepDossier,
  type DeepScanReport,
} from "./deep-scan";
import { buildStripeCheckoutParams, type StripeCheckoutInput } from "./stripe";

const MODEL = "openai/gpt-6-astra";

export type DeepScanCapabilities = {
  stripeConfigured: boolean;
  aiConfigured: boolean;
  ultraConfigured: boolean;
  billingSchemaReady: boolean;
};

export function getDeepScanCapabilities(): DeepScanCapabilities {
  return {
    stripeConfigured: Boolean(process.env["STRIPE_SECRET_KEY"]),
    aiConfigured: Boolean(process.env["LOVABLE_API_KEY"]),
    ultraConfigured: Boolean(process.env["CONTEXT_DEV_API_KEY"]),
    billingSchemaReady: false,
  };
}

const DOSSIER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "headline",
    "verdict",
    "keyFindings",
    "claimLedger",
    "subprocessorAnalysis",
    "prioritizedFixes",
  ],
  properties: {
    headline: { type: "string" },
    verdict: { type: "string" },
    keyFindings: { type: "array", items: { type: "string" } },
    claimLedger: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["claim", "category", "status", "impact", "sources"],
        properties: {
          claim: { type: "string" },
          category: {
            type: "string",
            enum: [
              "security",
              "hygiene",
              "subprocessors",
              "vulnerabilities",
              "deployment",
              "reliability",
              "agentic",
            ],
          },
          status: { type: "string", enum: ["verified", "gap", "risk"] },
          impact: { type: "string" },
          sources: { type: "array", items: { type: "string" } },
        },
      },
    },
    subprocessorAnalysis: {
      type: "object",
      additionalProperties: false,
      required: ["summary", "criticalVendors", "recommendedActions"],
      properties: {
        summary: { type: "string" },
        criticalVendors: { type: "array", items: { type: "string" } },
        recommendedActions: { type: "array", items: { type: "string" } },
      },
    },
    prioritizedFixes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "rationale", "estimatedImpact", "owner"],
        properties: {
          title: { type: "string" },
          rationale: { type: "string" },
          estimatedImpact: { type: "string" },
          owner: { type: "string" },
        },
      },
    },
  },
} as const;

const DOSSIER_INSTRUCTIONS = `You write grounded executive Deep Research audits for Boomer Index.
Rules:
1. Use ONLY the verified signals, official records, sub-processor risk records, and fix playbook math supplied in the prompt.
2. Never invent URLs, dates, certifications, or breach facts. Every claimLedger item must include 1-3 exact source URLs copied verbatim from the input.
3. Keep the headline concise (1 sentence) and verdict factual (2-3 sentences).
4. Rank prioritizedFixes by score reduction impact and implementation realism.`;

export async function executeDeepResearchScan(
  rawDomain: string,
): Promise<{ ok: true; report: DeepScanReport } | { ok: false; code: string; message: string }> {
  const key = process.env["CONTEXT_DEV_API_KEY"];
  if (!key) {
    return {
      ok: false,
      code: "missing_api_key",
      message: "Research provider is not configured yet.",
    };
  }

  const brandRes = await retrieveBrand({
    type: "by_domain",
    domain: rawDomain.trim().toLowerCase(),
    maxSpeed: true,
  });
  if (brandRes.status === 402 || brandRes.status === 429) {
    return { ok: false, code: "provider_quota", message: "Research provider quota reached." };
  }
  const brand = brandRes.brand;
  if (!brandRes.ok || !brand?.domain) {
    return { ok: false, code: "not_found", message: "Could not resolve company domain." };
  }

  const domain = brand.domain.toLowerCase().replace(/^www\./, "");
  const title = brand.title?.trim() || domain;
  const industryFields = industryStorage(brand.industries?.eic);
  const ticker = extractStockTicker(brand.stock);
  const now = Date.now();

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let priorStatusPageUrl: string | null = null;
  try {
    const { data } = await supabaseAdmin
      .from("lookups")
      .select("result")
      .eq("domain", domain)
      .maybeSingle();
    const saved = data?.result as unknown as Partial<BoomerResult> | null | undefined;
    if (typeof saved?.discovery?.statusPageUrl === "string") {
      priorStatusPageUrl = saved.discovery.statusPageUrl;
    }
  } catch {
    priorStatusPageUrl = null;
  }

  const [
    logo,
    [
      ultraRes,
      newsRes,
      officialRes,
      githubRes,
      agenticRes,
      securityRes,
      hibpRes,
      feedHacksRes,
      hygieneRes,
    ],
  ] = await Promise.all([
    pickBrandLogo(brand.logos),
    Promise.allSettled([
      runUltraResearch(title, domain, key, { statusPageUrl: priorStatusPageUrl }),
      runDeepNewsSearch(title, now, key),
      fetchOfficialRecords(domain, now, { ticker }),
      fetchGithubReleases(domain, title, now),
      fetchAgenticOfficialRecords(domain, now),
      fetchSecurityOfficialRecords(domain, now),
      findHibpBreachesForDomain(domain, now),
      readDomainFeedHacks(domain, now),
      fetchHygieneRecords(domain, new Date(now)),
    ]),
  ]);

  if (
    (ultraRes.status === "fulfilled" &&
      (ultraRes.value.status === 402 || ultraRes.value.status === 429)) ||
    (newsRes.status === "fulfilled" &&
      (newsRes.value.status === 402 || newsRes.value.status === 429))
  ) {
    return { ok: false, code: "provider_quota", message: "Research provider quota reached." };
  }

  await refreshSubprocessors(domain, title, { supabase: supabaseAdmin }).catch(() => null);
  const [subprocessors, subprocessorBreaches, peerRes] = await Promise.all([
    readSubprocessors(domain).catch(() => null),
    readSubprocessorBreachesForScoring(domain, now).catch(() => []),
    industryFields.industry
      ? supabaseAdmin
          .from("lookups")
          .select("score")
          .eq("industry", industryFields.industry)
          .eq("incomplete", false)
          .not("score", "is", null)
          .limit(500)
      : Promise.resolve({ data: null, error: null }),
  ]);

  const ultraData = (
    ultraRes.status === "fulfilled" && ultraRes.value.ok
      ? (ultraRes.value.json?.["json_content"] ?? {})
      : {}
  ) as UltraResearchData;
  const articles = (newsRes.status === "fulfilled" ? newsRes.value.articles : []) as NewsArticle[];
  const official = officialRes.status === "fulfilled" ? officialRes.value : {};
  const github = githubRes.status === "fulfilled" ? githubRes.value : null;
  const agenticOfficial = agenticRes.status === "fulfilled" ? agenticRes.value : null;
  const securityOfficial = securityRes.status === "fulfilled" ? securityRes.value : null;

  const mergedAgentic: AgenticOfficialRecords | null =
    agenticOfficial || github?.agentic
      ? {
          ...(agenticOfficial ?? {}),
          ...(github?.agentic?.openApiUrl && !agenticOfficial?.openApiUrl
            ? { openApiUrl: github.agentic.openApiUrl, openApiSourceLabel: "GitHub org" }
            : {}),
          ...(github?.agentic?.mcpServerUrl && !agenticOfficial?.mcpServerUrl
            ? { mcpServerUrl: github.agentic.mcpServerUrl, mcpSourceLabel: "GitHub org" }
            : {}),
        }
      : null;

  const changelogUrl =
    typeof ultraData.deployment?.changelog_url === "string" &&
    /^https?:\/\//i.test(ultraData.deployment.changelog_url)
      ? ultraData.deployment.changelog_url
      : null;
  let changelog = null;
  if (changelogUrl) {
    const scrape = await post(
      "/web/scrape",
      key,
      { url: changelogUrl, formats: { markdown: true } },
      25_000,
    ).catch(() => null);
    const md = scrape?.json?.["markdown"] as { success?: boolean; data?: unknown } | undefined;
    if (scrape?.ok && md?.success && typeof md.data === "string") {
      changelog = { url: changelogUrl, markdown: md.data.slice(0, 400_000) };
    }
  }

  official.changelog = changelog;
  official.github = github;
  official.agentic = mergedAgentic;
  official.security = securityOfficial;
  official.subprocessorBreaches = subprocessorBreaches;
  official.hygiene = hygieneRes.status === "fulfilled" ? hygieneRes.value : null;

  const hibpBreaches = hibpRes.status === "fulfilled" ? hibpRes.value : [];
  const feedHacks = feedHacksRes.status === "fulfilled" ? feedHacksRes.value : [];
  const existingBreaches = [...(ultraData.breaches ?? [])];
  const seenUrls = new Set(
    existingBreaches.map((b) => b?.source).filter((u): u is string => typeof u === "string"),
  );
  for (const h of hibpBreaches) {
    if (!seenUrls.has(h.sourceUrl)) {
      seenUrls.add(h.sourceUrl);
      existingBreaches.push({
        date: h.breachDate,
        summary: `Verified HIBP breach (${h.breachDate})`,
        source: h.sourceUrl,
      });
    }
  }
  const mergedArticles = filterNews(articles, title);
  for (const h of feedHacks) {
    if (h.product !== "hibp" && h.product !== "sec_8k" && isUrl(h.source_url)) {
      mergedArticles.push({ title: h.headline, url: h.source_url, published_at: h.published_on });
    }
  }

  const scored = buildScore(
    { ...ultraData, breaches: existingBreaches },
    mergedArticles,
    now,
    official,
    title,
    domain,
  );
  const nowIso = new Date(now).toISOString();
  const baseline: BoomerResult = {
    company: { name: title, domain, logo },
    industry: industryFields.industry,
    ...scored,
    researchedAt: nowIso,
    cached: false,
    methodVersion: BASELINE_METHOD_VERSION,
  };
  const result = attachTrial(
    baseline,
    {
      domain,
      now,
      research: { ...ultraData, breaches: existingBreaches },
      news: mergedArticles,
      verified: hibpBreaches,
      reports: feedHacks,
      official,
    },
    null,
    false,
  );

  const peerScores = ((peerRes.data ?? []) as Array<{ score: number | null }>)
    .map((r) => r.score)
    .filter((s): s is number => typeof s === "number" && Number.isFinite(s));
  const peerAverage = peerScores.length
    ? Math.round(peerScores.reduce((sum, s) => sum + s, 0) / peerScores.length)
    : null;
  const playbook = computeFixPlaybook(result, subprocessors);

  const allowedUrls = new Set<string>();
  for (const m of result.metrics) {
    for (const sig of m.signals) {
      if (isUrl(sig.sourceUrl)) allowedUrls.add(sig.sourceUrl.trim());
      if (isUrl(sig.evidenceUrl)) allowedUrls.add(sig.evidenceUrl.trim());
      for (const extra of sig.moreSources ?? []) {
        if (isUrl(extra)) allowedUrls.add(extra.trim());
      }
    }
  }
  if (isUrl(subprocessors?.sourceUrl)) allowedUrls.add(subprocessors.sourceUrl.trim());
  for (const v of subprocessors?.vendors ?? []) {
    if (isUrl(v.hackSourceUrl)) allowedUrls.add(v.hackSourceUrl.trim());
  }
  for (const extra of ultraData.deep_notes?.extra_sources ?? []) {
    if (isUrl(extra)) allowedUrls.add(extra.trim());
  }
  if (isUrl(ultraData.deep_notes?.subprocessor_page_url)) {
    allowedUrls.add(ultraData.deep_notes.subprocessor_page_url.trim());
  }

  const fallbackReport = buildPreviewDossier(result, subprocessors, peerAverage);
  if (!process.env["LOVABLE_API_KEY"]) {
    return {
      ok: true,
      report: {
        ...fallbackReport,
        dossier: { ...fallbackReport.dossier, mode: "ultra" },
      },
    };
  }

  const promptPayload = {
    company: result.company,
    score: result.score,
    industry: result.industry,
    peerAverage,
    autoCookedReason: result.autoCookedReason ?? null,
    deepNotes: ultraData.deep_notes ?? null,
    metrics: result.metrics.map((m) => ({
      name: m.name,
      score: m.score,
      usedWeight: m.usedWeight,
      breakdown: m.breakdown ?? null,
      signals: m.signals.slice(0, 10),
    })),
    subprocessors: subprocessors
      ? {
          status: subprocessors.status,
          sourceUrl: subprocessors.sourceUrl,
          totalPenaltyPoints: subprocessors.totalPenaltyPoints ?? 0,
          summary: subprocessors.summary,
          breachedVendors: subprocessors.vendors.filter((v) => (v.hackPoints ?? 0) > 0),
        }
      : null,
    fixPlaybook: playbook,
  };

  try {
    const stream = await streamResponse({
      model: MODEL,
      instructions: DOSSIER_INSTRUCTIONS,
      input: JSON.stringify(promptPayload),
      text: {
        format: {
          type: "json_schema",
          name: "deep_scan_dossier",
          schema: DOSSIER_SCHEMA,
          strict: true,
        },
      },
    });
    let text = "";
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") text += event.delta;
    }
    const parsed = JSON.parse(text) as unknown;
    const sanitized = sanitizeDeepDossier(parsed, allowedUrls, nowIso, "ultra");
    if (sanitized) {
      return {
        ok: true,
        report: {
          domain,
          companyName: title,
          score: result.score,
          methodVersion: CURRENT_METHOD_VERSION,
          researchedAt: nowIso,
          peerAverage,
          industry: result.industry,
          playbook,
          dossier: sanitized,
        },
      };
    }
  } catch (err) {
    console.error("Deep research AI synthesis failed, returning deterministic ultra dossier", err);
  }

  return {
    ok: true,
    report: {
      ...fallbackReport,
      dossier: { ...fallbackReport.dossier, mode: "ultra" },
    },
  };
}

export async function createStripeCheckoutSession(
  input: StripeCheckoutInput,
): Promise<{ sessionId: string; url: string }> {
  const stripeKey = process.env["STRIPE_SECRET_KEY"];
  if (!stripeKey) {
    throw new Error("Stripe billing is not configured yet.");
  }
  const params = buildStripeCheckoutParams(input);
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${stripeKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error("Could not create Stripe Checkout session.");
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!json || typeof json["id"] !== "string" || typeof json["url"] !== "string") {
    throw new Error("Could not create Stripe Checkout session.");
  }
  return { sessionId: json["id"], url: json["url"] };
}
