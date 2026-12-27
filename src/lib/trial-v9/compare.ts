// This private adapter intentionally reads the input fields used by a4423cd.
// Never feed a current eight-metric score or current reweighting into either arm.
import { extractHibpBreachDate, formatHibpHeadline } from "./evidence";
import { BASELINE_METHOD_VERSION, TRIAL_INPUT_REVISION } from "../history";
import type { IncidentInputs } from "../incident-watch";
import type { BoomerResult as Current } from "../scoring";
import {
  buildScore,
  filterNews,
  isUrl,
  type OfficialRecords,
  type Research,
  type BoomerResult,
  type CveOfficialRecord,
} from "./scoring";
import { compareMethods } from "./scoring-v10";
import { reconcileIncidents } from "./incident-watch";

export function trialComparison(
  current: Pick<Current, "company" | "industry">,
  input: IncidentInputs,
) {
  const {
    domain,
    now,
    news: articles = [],
    verified: hibpBreaches = [],
    reports: feedHacks = [],
  } = input;
  const {
    company: { name: title, logo },
    industry,
  } = current;
  const research: Research = input.research ?? {};
  const {
    nvd = null,
    sec = null,
    security = null,
    changelog = null,
    github = null,
    kev = null,
    cves = null,
    csaf = null,
    statusPage = null,
    agentic = null,
    subprocessorBreaches = null,
    hygiene = null,
  } = input.official ?? {};
  const official: OfficialRecords = {
    nvd,
    sec,
    security,
    changelog,
    github,
    kev,
    csaf,
    statusPage,
    agentic,
    subprocessorBreaches,
    hygiene,
    cves: cves?.filter((v): v is CveOfficialRecord => v.fixSource !== "vendor-advisory") ?? null,
  };
  // Merge verified HIBP catalog breaches and stored daily hacks (SEC 8-K / RSS / news) into scoring inputs.
  const existingBreaches = [...(research.breaches ?? [])];
  const seenBreachUrls = new Set(
    existingBreaches.map((b) => b?.source).filter((url): url is string => typeof url === "string"),
  );
  for (const h of hibpBreaches) {
    if (seenBreachUrls.has(h.sourceUrl)) continue;
    seenBreachUrls.add(h.sourceUrl);
    existingBreaches.push({
      date: h.breachDate,
      summary: formatHibpHeadline(h),
      source: h.sourceUrl,
    });
  }
  for (const h of feedHacks) {
    if (h.product === "hibp" && !seenBreachUrls.has(h.source_url)) {
      seenBreachUrls.add(h.source_url);
      existingBreaches.push({
        date: extractHibpBreachDate(h.headline) ?? h.published_on,
        summary: h.headline,
        source: h.source_url,
      });
    }
  }
  const mergedResearch: Research = existingBreaches.length
    ? { ...research, breaches: existingBreaches }
    : research;

  const secFromFeed = feedHacks.filter((h) => h.product === "sec_8k");
  if (secFromFeed.length) {
    const existingSec = [...(official.sec ?? [])];
    const seenSecUrls = new Set(existingSec.map((f) => f.sourceUrl));
    for (const h of secFromFeed) {
      if (seenSecUrls.has(h.source_url)) continue;
      seenSecUrls.add(h.source_url);
      existingSec.push({ form: "8-K", filedAt: h.published_on, sourceUrl: h.source_url });
    }
    official.sec = existingSec;
  }

  const mergedArticles = filterNews(Array.isArray(articles) ? articles : [], title);
  const seenNewsUrls = new Set(mergedArticles.map((a) => a.url));
  for (const h of feedHacks) {
    if (h.product === "hibp" || h.product === "sec_8k") continue;
    if (!isUrl(h.source_url) || seenNewsUrls.has(h.source_url)) continue;
    seenNewsUrls.add(h.source_url);
    mergedArticles.push({ title: h.headline, url: h.source_url, published_at: h.published_on });
  }

  const scored = buildScore(mergedResearch, mergedArticles, now, official, title, domain);
  const result: BoomerResult = {
    company: { name: title, domain, logo },
    industry,
    ...scored,
    researchedAt: new Date(now).toISOString(),
    cached: false,
    methodVersion: BASELINE_METHOD_VERSION,
  };

  const events = reconcileIncidents({
    ...input,
    research: mergedResearch,
    news: mergedArticles,
    official,
  });
  const latest = {
    ...compareMethods(result, mergedResearch, official, events, now),
    inputRevision: TRIAL_INPUT_REVISION,
  };
  return { latest, events };
}
