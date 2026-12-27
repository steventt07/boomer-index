// Serves the plain-text side of the site, from saved data only. It never starts a paid lookup.
// src/start.ts calls `agentAnswer` before a page renders and `pointAgents` after.
import {
  agentsMarkdown,
  authMarkdown,
  closedRoastMarkdown,
  companyMarkdown,
  compareMarkdown,
  docsMarkdown,
  homeMarkdown,
  houseRulesMarkdown,
  legalMarkdown,
  markdownPath,
  pageAt,
  pageAtMarkdown,
  pagePath,
  prefersMarkdown,
  roastPageMarkdown,
  roastsMarkdown,
  sitemapMarkdown,
  SKILL_PATH,
  skillMarkdown,
  SKILLS_INDEX_PATH,
  skillsIndex,
  unscoredMarkdown,
  WELL_KNOWN,
  type AgentPage,
  type CompanyTalk,
} from "./agent-pages";
import {
  getCachedCompanyLookup,
  getCachedLeaderboard,
  getCachedScoredCompanies,
} from "./cached-reads.server";
import { PRIVACY, TERMS } from "./legal";
import { readCrowd, readFeed, readRoast } from "./roasts.server";
import { unpackCompanies } from "./scored-companies";
import type { BoomerResult } from "./scoring";
import { SITE_URL } from "./site";

/** The saved report, or null when we have none. Throws when it could not be read. */
async function savedReport(domain: string): Promise<BoomerResult | null> {
  const lookup = await getCachedCompanyLookup(domain, false);
  return lookup.ok ? lookup.result : null;
}

/** What visitors said. It is an extra, so trouble here never costs the page its report. */
async function companyTalk({ company, incomplete, score }: BoomerResult): Promise<CompanyTalk> {
  if (incomplete || score === null) return null;
  try {
    const [feed, crowd] = await Promise.all([
      readFeed({ sort: "hot", domain: company.domain }),
      readCrowd(company.domain),
    ]);
    return feed.enabled && crowd.enabled ? { crowd: crowd.crowd, roasts: feed.roasts } : null;
  } catch {
    return null;
  }
}

const roastsOpen = async () => (await readFeed({ sort: "hot" })).enabled;

async function render(page: AgentPage): Promise<string | null> {
  switch (page.kind) {
    case "home": {
      const board = await getCachedLeaderboard().catch(() => null);
      return homeMarkdown(board && { freshest: board.leastCooked, mostCooked: board.mostCooked });
    }
    case "company": {
      const result = await savedReport(page.domain);
      return result
        ? companyMarkdown(result, await companyTalk(result))
        : unscoredMarkdown(page.domain);
    }
    case "compare": {
      const { a, b } = page;
      const [resultA, resultB] =
        a && b ? await Promise.all([savedReport(a), savedReport(b)]) : [null, null];
      return compareMarkdown(a, b, resultA, resultB);
    }
    case "roasts": {
      const feed = await readFeed({ sort: "hot" });
      return roastsMarkdown(feed.enabled ? feed.roasts : null);
    }
    case "roast": {
      const thread = await readRoast(page.id);
      if (!thread.enabled) return closedRoastMarkdown(page.id);
      return thread.roast && roastPageMarkdown(thread.roast, thread.replies);
    }
    case "house-rules":
      return houseRulesMarkdown(await roastsOpen());
    case "agents":
      return agentsMarkdown(await roastsOpen());
    case "docs":
      return docsMarkdown();
    case "terms":
      return legalMarkdown(TERMS, await roastsOpen());
    case "privacy":
      return legalMarkdown(PRIVACY, await roastsOpen());
  }
}

/** A page of the site as markdown, by its normal address. Null when there is no such page. */
export async function agentPage(path: string): Promise<string | null> {
  const { pathname, search } = new URL(path, SITE_URL);
  const page = pageAt(pathname, search);
  return page && render(page);
}

// ---------- Requests ----------

const MARKDOWN = "text/markdown; charset=utf-8";
const OPEN = { "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" };
const SHORT_CACHE = "public, max-age=60";

const markdownResponse = (
  body: string,
  canonical: string,
  headers: Record<string, string>,
  status = 200,
) =>
  new Response(body, {
    status,
    headers: {
      ...OPEN,
      "Content-Type": MARKDOWN,
      Vary: "Accept",
      Link: `<${SITE_URL}${canonical}>; rel="canonical"`,
      ...headers,
    },
  });
const NOINDEX = { "X-Robots-Tag": "noindex", "Cache-Control": SHORT_CACHE };

async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const jsonResponse = (body: object, type = "application/json") =>
  new Response(JSON.stringify(body, null, 2), {
    headers: { ...OPEN, "Content-Type": type, "Cache-Control": SHORT_CACHE },
  });

/** The files agents look for by name. */
async function namedFile(pathname: string): Promise<Response | null> {
  if (Object.hasOwn(WELL_KNOWN, pathname)) {
    const { body, type } = WELL_KNOWN[pathname]!;
    return jsonResponse(body, type);
  }
  switch (pathname) {
    case SKILLS_INDEX_PATH:
      return jsonResponse(skillsIndex(await sha256(skillMarkdown())));
    case "/skill.md":
    case SKILL_PATH:
      return markdownResponse(skillMarkdown(), "/skill.md", NOINDEX);
    case "/auth.md":
      return markdownResponse(authMarkdown(await roastsOpen()), pathname, NOINDEX);
    case "/sitemap.md": {
      const companies = await getCachedScoredCompanies().catch(() => []);
      return markdownResponse(sitemapMarkdown(unpackCompanies(companies)), pathname, NOINDEX);
    }
  }
  return null;
}

async function companyFile(domain: string, explicit: boolean) {
  const path = "/c/" + domain;
  try {
    const result = await savedReport(domain);
    if (!result)
      return markdownResponse(
        unscoredMarkdown(domain),
        path,
        { ...NOINDEX, "Cache-Control": "no-store" },
        404,
      );
    return markdownResponse(
      companyMarkdown(result, await companyTalk(result)),
      "/c/" + result.company.domain,
      explicit ? NOINDEX : { "Cache-Control": "private, no-store" },
    );
  } catch {
    return markdownResponse(
      "Saved report temporarily unavailable. Please retry shortly.",
      path,
      { ...NOINDEX, "Cache-Control": "no-store", "Retry-After": "60" },
      503,
    );
  }
}

/** The page at a `.md` address. */
async function markdownFile(pathname: string, search: string): Promise<Response | null> {
  const page = pageAtMarkdown(pathname, search);
  if (!page) return null;
  try {
    // .md is also a country's domain, so /c/shop.com.md could be the page of shop.com.md itself.
    if (page.kind === "company") {
      const response = await companyFile(page.domain, true);
      if (response.status === 404) {
        const itself = pageAt(pathname);
        if (itself?.kind === "company" && (await savedReport(itself.domain))) return null;
      }
      return response;
    }
    const body = await render(page);
    return body ? markdownResponse(body, pagePath(page), NOINDEX) : null;
  } catch {
    console.error("Markdown page failed.");
    return new Response(null, {
      status: 302,
      headers: { Location: pagePath(page), "Cache-Control": "no-store" },
    });
  }
}

/** The answer for an agent, or null to carry on to the normal page. Never throws. */
export async function agentAnswer(request: Request): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  try {
    const { pathname, search } = new URL(request.url);
    let answer = (await namedFile(pathname)) ?? (await markdownFile(pathname, search));
    if (!answer && prefersMarkdown(request.headers.get("accept"))) {
      const page = pageAt(pathname, search);
      if (page?.kind === "company") answer = await companyFile(page.domain, false);
      const body = !answer && page && (await render(page));
      // Some caches ignore Vary, and a cached copy here would reach people's browsers.
      if (body) {
        answer = markdownResponse(body, pagePath(page), { "Cache-Control": "private, no-store" });
      }
    }
    return answer && request.method === "HEAD" ? new Response(null, answer) : answer;
  } catch {
    console.error("Agent answer failed.");
    return null;
  }
}

/** Tells agents that read our HTML where the plain-text version is. Never breaks the page. */
export function pointAgents(request: Request, { headers, status }: Response): void {
  if (!headers.get("content-type")?.startsWith("text/html")) return;
  try {
    const { pathname, search } = new URL(request.url);
    const page = pageAt(pathname, search);
    headers.set("X-Llms-Txt", "/llms.txt");
    if (!page) return;
    headers.append("Vary", "Accept");
    if (status === 200) {
      headers.append("Link", `<${markdownPath(page)}>; rel="alternate"; type="text/markdown"`);
    }
  } catch {
    // Some responses have locked headers. The page matters more than the hint.
  }
}
