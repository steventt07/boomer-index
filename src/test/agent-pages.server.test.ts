import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentAnswer, agentPage, pointAgents } from "@/lib/agent-pages.server";
import { SAMPLE_REPLIES, SAMPLE_ROASTS } from "@/lib/roasts-fixtures";

const read = vi.hoisted(() => ({
  lookup: vi.fn(),
  board: vi.fn(),
  companies: vi.fn(),
  feed: vi.fn(),
  roast: vi.fn(),
  crowd: vi.fn(),
}));
vi.mock("@/lib/cached-reads.server", () => ({
  getCachedCompanyLookup: read.lookup,
  getCachedLeaderboard: read.board,
  getCachedScoredCompanies: read.companies,
}));
vi.mock("@/lib/roasts.server", () => ({
  readFeed: read.feed,
  readRoast: read.roast,
  readCrowd: read.crowd,
}));

const saved = (domain: string) => ({
  ok: true,
  result: {
    company: { name: domain, domain, logo: null },
    industry: null,
    score: 30,
    incomplete: false,
    metrics: [],
    missingMetrics: [],
    researchedAt: "2026-12-10T10:00:00Z",
    cached: true,
  },
});
const HTML = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const ask = (path: string, accept = HTML, method = "GET") =>
  agentAnswer(
    new Request(`https://boomerindex.com${path}`, { method, headers: { Accept: accept } }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  read.lookup.mockImplementation(async (domain: string) =>
    domain === "stripe.com" || domain === "shop.com.md" ? saved(domain) : { ok: false },
  );
  read.board.mockResolvedValue({ leastCooked: [], mostCooked: [] });
  read.companies.mockResolvedValue([["stripe.com", "Stripe", null, 4, 0]]);
  read.feed.mockResolvedValue({ enabled: false });
  read.crowd.mockResolvedValue({ enabled: false });
  read.roast.mockResolvedValue({ enabled: false });
});

describe("agentAnswer", () => {
  it("serves the .md address to anyone, kept out of search", async () => {
    const answer = (await ask("/c/stripe.com.md"))!;
    expect(answer.status).toBe(200);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      "content-type": "text/markdown; charset=utf-8",
      vary: "Accept",
      link: '<https://boomerindex.com/c/stripe.com>; rel="canonical"',
      "x-robots-tag": "noindex",
    });
    expect(await answer.text()).toContain("# stripe.com");
  });

  it("serves the normal address only to those who ask for markdown", async () => {
    expect(await ask("/c/stripe.com")).toBeNull();
    expect(await ask("/c/stripe.com", "*/*")).toBeNull();
    const answer = (await ask("/c/stripe.com", "text/markdown, text/html, */*"))!;
    expect(answer.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(answer.headers.get("vary")).toBe("Accept");
    // A shared cache that ignores Vary must never keep this for browsers.
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    expect(answer.headers.has("x-robots-tag")).toBe(false);
  });

  it("answers HEAD without a body and leaves other methods alone", async () => {
    const head = (await ask("/roasts.md", HTML, "HEAD"))!;
    expect(head.headers.get("content-type")).toContain("text/markdown");
    expect(await head.text()).toBe("");
    expect(await ask("/roasts.md", "text/markdown", "POST")).toBeNull();
  });

  it("reports outages without redirecting or inventing a missing report", async () => {
    read.lookup.mockRejectedValue(new Error("down"));
    expect((await ask("/c/stripe.com", "text/markdown"))?.status).toBe(503);
    const file = (await ask("/c/stripe.com.md"))!;
    expect([
      file.status,
      file.headers.get("cache-control"),
      file.headers.get("retry-after"),
    ]).toEqual([503, "no-store", "60"]);
    read.feed.mockRejectedValue(new Error("down"));
    expect(await ask("/auth.md")).toBeNull();
  });

  it("knows .md is a country too", async () => {
    expect(await ask("/c/shop.com.md")).toBeNull();
    expect(await (await ask("/c/shop.com.md.md"))!.text()).toContain("# shop.com.md");
  });

  it("says a company is not checked instead of looking it up", async () => {
    expect((await ask("/c/nobody.com.md"))?.status).toBe(404);
    expect(await (await ask("/c/nobody.com.md"))!.text()).toContain("**Not checked yet.**");
  });

  it("leaves pages it does not know to the site", async () => {
    for (const path of ["/foo.md", "/mod", "/u/someone", "/roast/x.md", "/llms.txt"]) {
      expect(await ask(path, "text/markdown")).toBeNull();
    }
  });

  it("shows a roast when open, nothing when it is gone, and says so when closed", async () => {
    const path = `/roast/${SAMPLE_ROASTS[0]!.id}.md`;
    expect(await (await ask(path))!.text()).toContain("not open yet");
    read.roast.mockResolvedValue({ enabled: true, roast: null, replies: [] });
    expect(await ask(path)).toBeNull();
    read.roast.mockResolvedValue({
      enabled: true,
      roast: SAMPLE_ROASTS[0],
      replies: SAMPLE_REPLIES,
    });
    expect(await (await ask(path))!.text()).toContain(`> ${SAMPLE_REPLIES[0]!.body}`);
  });

  it("opens and closes sign-up with the roasts", async () => {
    expect(await (await ask("/auth.md"))!.text()).toContain("Sign-up is not open yet");
    read.feed.mockResolvedValue({ enabled: true, roasts: [], nextCursor: null });
    expect(await (await ask("/auth.md"))!.text()).toContain("## Step 2: register");
  });

  it("publishes the digest of the very skill it serves", async () => {
    const index = await (await ask("/.well-known/agent-skills/index.json"))!.json();
    const [skill] = index.skills;
    const bytes = await (await ask(skill.url))!.arrayBuffer();
    const digest = createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
    expect(skill.digest).toBe(`sha256:${digest}`);
    expect(await (await ask("/skill.md"))!.text()).toBe(new TextDecoder().decode(bytes));
  });

  it("serves the discovery files with their types", async () => {
    const type = async (path: string) => (await ask(path))!.headers.get("content-type");
    expect(await type("/.well-known/api-catalog")).toMatch(/^application\/linkset\+json/);
    expect(await type("/.well-known/mcp.json")).toBe("application/json");
    expect(await type("/.well-known/oauth-protected-resource")).toBe("application/json");
    expect(await ask("/.well-known/security.txt")).toBeNull();
    expect(await (await ask("/sitemap.md"))!.text()).toContain("/c/stripe.com.md");
  });
});

describe("agentPage", () => {
  it("gives markdown for a path, or null", async () => {
    expect(await agentPage("/compare?a=stripe.com&b=nobody.com")).toContain("nobody.com");
    expect(await agentPage("/mod")).toBeNull();
  });
});

describe("pointAgents", () => {
  const mark = (path: string, init: ResponseInit = {}) => {
    const response = new Response("", {
      headers: { "Content-Type": "text/html; charset=utf-8", Link: "</a.css>; rel=preload" },
      ...init,
    });
    pointAgents(new Request(`https://boomerindex.com${path}`), response);
    return response.headers;
  };
  it("adds the plain-text address and keeps what was there", () => {
    const headers = mark("/company/stripe.com");
    expect(headers.get("link")).toBe(
      '</a.css>; rel=preload, </c/stripe.com.md>; rel="alternate"; type="text/markdown"',
    );
    expect(headers.get("x-llms-txt")).toBe("/llms.txt");
    expect(headers.get("vary")).toBe("Accept");
  });
  it("points nowhere from pages without one, and leaves data alone", () => {
    expect(mark("/mod").get("link")).toBe("</a.css>; rel=preload");
    expect(mark("/", { headers: { "Content-Type": "application/json" } }).has("vary")).toBe(false);
  });
  it("never breaks a response with locked headers", () => {
    const locked = Response.redirect("https://boomerindex.com/");
    expect(() => pointAgents(new Request("https://boomerindex.com/"), locked)).not.toThrow();
  });
});
