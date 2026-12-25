import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Loader2,
  Play,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Frame, FramePanel } from "@/components/ui/frame";
import {
  CURRENT_METHOD_ANNOTATION,
  CURRENT_METHOD_SHORT,
  CURRENT_METHOD_VERSION,
} from "@/lib/history";
import { MCP_TOOLS } from "@/lib/mcp-server";
import {
  PUBLIC_METRICS_GUARANTEES,
  PUBLIC_SIGNAL_CATEGORIES,
  PUBLIC_SIGNAL_SOURCES,
  PUBLIC_SOURCE_COUNT,
} from "@/lib/public-metrics";
import { normalizePublicDomain } from "@/lib/trust-policy";
import { sanitizeRawPreview, sanitizeText } from "@/lib/safe-text";

type SnippetLang = "curl" | "typescript" | "python" | "action" | "mcp";

type EndpointSpec = {
  id: string;
  method: "GET" | "GET / POST" | "POST / GET";
  path: string;
  tag: "DB-only" | "Passive DNS" | "Live free";
  format: "json" | "svg" | "xml";
  summary: string;
  buildPath: (domain: string, compareDomain: string) => string;
  postBody?: string;
};

type LiveTryState = {
  loading: boolean;
  status?: number;
  durationMs?: number;
  format: "json" | "svg" | "xml";
  previewUrl?: string;
  bodyText?: string;
  error?: string;
};

const ENDPOINTS: readonly EndpointSpec[] = [
  {
    id: "score",
    method: "GET",
    path: "/api/public/v1/score",
    tag: "DB-only",
    format: "json",
    summary: `Read the cached ${CURRENT_METHOD_SHORT} score, rawScore, rankPool, incident watch, eight metrics and cited evidence.`,
    buildPath: (d) => `/api/public/v1/score?domain=${encodeURIComponent(d)}`,
  },
  {
    id: "signals",
    method: "GET",
    path: "/api/public/v1/signals",
    tag: "Live free",
    format: "json",
    summary:
      "Free live multi-registry audit: DoH DNS, security.txt, Is Agentic, Manufact, MCP Registry & APIs.guru (0 credits).",
    buildPath: (d) => `/api/public/v1/signals?domain=${encodeURIComponent(d)}`,
  },
  {
    id: "verify",
    method: "GET",
    path: "/api/public/v1/verify",
    tag: "DB-only",
    format: "json",
    summary: "Deterministic procurement / CI gate evaluating maxScore, breaches & sub-processors.",
    buildPath: (d) =>
      `/api/public/v1/verify?domain=${encodeURIComponent(d)}&maxScore=60&blockActiveCritical=true`,
  },
  {
    id: "hygiene",
    method: "GET",
    path: "/api/public/v1/hygiene",
    tag: "Passive DNS",
    format: "json",
    summary: "Live free DoH DNS (DMARC, SPF, CAA, DNSSEC) + security.txt audit with DNS fixes.",
    buildPath: (d) => `/api/public/v1/hygiene?domain=${encodeURIComponent(d)}`,
  },
  {
    id: "audit",
    method: "GET / POST",
    path: "/api/public/v1/audit",
    tag: "DB-only",
    format: "json",
    summary: "Batch-audit up to 25 vendors + shared sub-processor single points of failure.",
    buildPath: (d, b) => `/api/public/v1/audit?domains=${encodeURIComponent(`${d},${b}`)}`,
  },
  {
    id: "blast-radius",
    method: "GET",
    path: "/api/public/v1/blast-radius",
    tag: "DB-only",
    format: "json",
    summary: "N-hop transitive sub-processor dependency graph across indexed companies.",
    buildPath: (d) => `/api/public/v1/blast-radius?vendor=${encodeURIComponent(d)}&hops=4`,
  },
  {
    id: "leaderboard",
    method: "GET",
    path: "/api/public/v1/leaderboard",
    tag: "DB-only",
    format: "json",
    summary: "Bulk public research dataset of scored companies and industry averages.",
    buildPath: () => "/api/public/v1/leaderboard?limit=20",
  },
  {
    id: "badge",
    method: "GET",
    path: "/api/public/badge",
    tag: "DB-only",
    format: "svg",
    summary: "Compact shields-style SVG badge for GitHub READMEs and vendor docs.",
    buildPath: (d) => `/api/public/badge?domain=${encodeURIComponent(d)}`,
  },
  {
    id: "card",
    method: "GET",
    path: "/api/public/card",
    tag: "DB-only",
    format: "svg",
    summary: "Dynamic 1200×630 OpenGraph SVG scorecard (light or dark theme).",
    buildPath: (d) => `/api/public/card?domain=${encodeURIComponent(d)}&theme=light`,
  },
  {
    id: "compare-card",
    method: "GET",
    path: "/api/public/compare-card",
    tag: "DB-only",
    format: "svg",
    summary: "Side-by-side 1200×630 VS comparison OpenGraph SVG card for two domains.",
    buildPath: (d, b) =>
      `/api/public/compare-card?a=${encodeURIComponent(d)}&b=${encodeURIComponent(b)}&theme=light`,
  },
  {
    id: "feed-xml",
    method: "GET",
    path: "/api/public/feed.xml",
    tag: "DB-only",
    format: "xml",
    summary: "RSS 2.0 syndication feed of attributed daily breaches, SEC 8-K & KEV alerts.",
    buildPath: () => "/api/public/feed.xml",
  },
  {
    id: "feed-json",
    method: "GET",
    path: "/api/public/feed.json",
    tag: "DB-only",
    format: "json",
    summary: "JSON Feed v1.1 for Slack/Discord automation and threat intel readers.",
    buildPath: () => "/api/public/feed.json",
  },
  {
    id: "mcp",
    method: "POST / GET",
    path: "/api/public/mcp",
    tag: "DB-only",
    format: "json",
    summary: "Stateless Streamable HTTP JSON-RPC 2.0 MCP server exposing 6 public tools.",
    buildPath: () => "/api/public/mcp",
  },
];

const METHODOLOGY_ROWS = [
  {
    pillar: "Tool tiers",
    weight: "24%",
    sources: "None connected yet",
    rules:
      "Currently No data (used weight 0%) pending a within-category benchmark source. Excluded from scoring and reweighted across the available metrics with the 2× cap.",
  },
  {
    pillar: "Security posture",
    weight: "24%",
    sources: "HIBP, SEC EDGAR 8-K Item 1.05, Disclose.io, FedRAMP, Security press, Sub-processors",
    rules:
      "Controls contribute up to 35 points. Confirmed direct incidents contribute up to 65 points. Unverified claims and supplier-only incidents carry no direct history points.",
  },
  {
    pillar: "Rate of change",
    weight: "20%",
    sources: "Changelog feeds/pages, GitHub org releases, context.dev company search (founded_year)",
    rules:
      "50/50 average (rounded; always scored, never No data). Shipping acceleration compares distinct UTC release days in (now-90d, now] (R) vs (now-180d, now-90d] (P): R+P<2 → 100 (unknown), P=0 & R>0 → 10, R/P ≥1.5 → 10, ≥1.1 → 30, ≥0.9 → 50, ≥0.5 → 70, <0.5 → 90. Pre-AI vs post-AI: founded_year ≥2022 → 15, <2022 → 85, missing/unmatched → 100.",
  },
  {
    pillar: "Email & web hygiene",
    weight: "6.4%",
    sources:
      "Cloudflare & Google DoH DNS, RFC 9116 /.well-known/security.txt, optional Cloudflare Radar PQC & mobile PageSpeed",
    rules:
      "Passive check normalized across observed checks: DMARC (35: reject 0, quarantine 10, none 25, missing 35), SPF (25: -all 0, ~all 8, permissive 20, missing 25), security.txt (15: valid 0, incomplete 7, expired 12, missing 15), CAA (15), DNSSEC AD bit (10), plus optional Post-Quantum TLS (10) and Web Speed (10).",
  },
  {
    pillar: "Vulnerabilities fixed",
    weight: "5.6%",
    sources:
      "CISA KEV, Cloudflare Zero Wire, cve.now, NVD (mitre CNA map), CVE.org, OSV.dev, GHSA, CSAF, FIRST EPSS",
    rules:
      "Three dated fixes establish a normal sample. When more than half are unknown, the score blends measured lag with the KEV baseline. Below three, overdue or undated KEVs take precedence. Otherwise one or two verified fixes receive reduced weight (5.6/3% ≈ 1.87% per dated fix). Without dates, verified patch status can contribute up to 1.87%.",
  },
  {
    pillar: "Time to deployment",
    weight: "6.4%",
    sources: "GitHub org Atom/REST releases, declared changelog feeds/pages",
    rules:
      "Measured median release gap in last 180d (>=3 releases): <=3d 10, <=10d 20, <=21d 30, <=45d 40, <=120d 65, slower 85.",
  },
  {
    pillar: "Reliability",
    weight: "5.6%",
    sources: "Declared status-page feeds, availability outage reports",
    rules:
      "Starts at 30. +15 per deduplicated 2y outage (max +60), −15 credit for operating a public status page.",
  },
  {
    pillar: "Agentic readiness",
    weight: "8%",
    sources:
      "APIs.guru, official MCP Registry, Manufact catalog (display-only score), Is Agentic (Vercel/Ora, apex + developer subdomains), /llms.txt (including SDK/CLI links), verified GitHub repos & company developer/docs hosts",
    rules:
      "Higher = more cooked. Checklist is scored over all five checks totaling 100: 100 × (1 − found / 100) using MCP server 35, Public API 25, OpenAPI docs 15, official SDK/CLI 15, and owned-domain llms.txt 10 (apex, developer/docs hosts, or verified alias domains). Unchecked/unknown items remain labeled unknown and carry their full penalty (counts against score). No data applies only when there are no checklist checks at all and no Is Agentic report. Blends 65/35 with Is Agentic readiness when a Vercel/Ora scan exists (using a developer-host report if better when the apex scan is missing or weak); when missing, no Is Agentic score is invented or blended.",
  },
] as const;

export const Route = createFileRoute("/docs")({
  staticData: { sitemap: true },
  head: () => {
    const title = `Public API, MCP Server and ${CURRENT_METHOD_SHORT} scoring — Boomer Index`;
    const description = `Interactive OpenAPI explorer, stateless Streamable HTTP MCP reference, free passive DNS/security.txt hygiene check, and complete ${CURRENT_METHOD_VERSION} scoring specification.`;
    const canonical = "https://boomerindex.com/docs";
    const imageUrl = "https://boomerindex.com/og-how-cooked.png";
    const imageAlt = "Boomer Index — Public API & Scoring Methodology";
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { property: "og:url", content: canonical },
        { property: "og:image", content: imageUrl },
        { property: "og:image:type", content: "image/png" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { property: "og:image:alt", content: imageAlt },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        { name: "twitter:image", content: imageUrl },
        { name: "twitter:image:alt", content: imageAlt },
      ],
      links: [{ rel: "canonical", href: canonical }],
    };
  },
  component: DocsPage,
});

function formatEndpointResponse(text: string, format: "json" | "svg" | "xml"): string {
  let formatted = text;
  if (format === "json") {
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      formatted = text;
    }
  }
  const maxChars = 2400;
  return formatted.length > maxChars
    ? `${formatted.slice(0, maxChars)}\n… (${formatted.length - maxChars} more characters)`
    : formatted;
}

function buildDocsSnippets(
  origin: string,
  domain: string,
  compareDomain: string,
): Record<SnippetLang, string> {
  return {
    curl: `# 1. Cached company scorecard + evidence confidence (DB-only, zero auth)
curl -fsS "${origin}/api/public/v1/score?domain=${domain}" | jq '{score: .result.score, method: .result.methodVersion, watch: .result.incidentWatch, evidence}'

# 2. Free live multi-registry public signals check (DoH DNS + security.txt + Is Agentic + MCP + OpenAPI)
curl -fsS "${origin}/api/public/v1/signals?domain=${domain}" | jq '{paidCreditsUsed, liveSourcesChecked, agentic: .agentic.metric.score}'

# 3. Free live passive DNS & security.txt hygiene audit
curl -fsS "${origin}/api/public/v1/hygiene?domain=${domain}" | jq .remediations

# 4. CI / procurement guardrail (HTTP 422 on failure)
curl -i "${origin}/api/public/v1/verify?domain=${domain}&maxScore=60&blockActiveCritical=true&strictStatus=true"`,
    typescript: `const base = "${origin}";

const [scoreRes, liveSignalsRes] = await Promise.all([
  fetch(\`\${base}/api/public/v1/score?domain=${domain}\`).then((r) => r.json()),
  fetch(\`\${base}/api/public/v1/signals?domain=${domain}\`).then((r) => r.json()),
]);

console.log(scoreRes.result?.score, scoreRes.evidence?.label, liveSignalsRes.liveSignalCount);`,
    python: `import requests

base = "${origin}"
score = requests.get(f"{base}/api/public/v1/score", params={"domain": "${domain}"}, timeout=10).json()
hygiene = requests.get(f"{base}/api/public/v1/hygiene", params={"domain": "${domain}"}, timeout=10).json()

print("Score:", score.get("result", {}).get("score"))
print("Hygiene issues:", [r["title"] for r in hygiene.get("remediations", []) if r["status"] != "pass"])`,
    action: `- name: Vendor risk gate
  uses: steventt07/boomer-index@main
  with:
    manifest-files: "package.json, .env.example"
    domains: "${domain}, ${compareDomain}"
    max-score: "60"
    block-active-critical: "true"
    block-critical-subprocessor: "false"`,
    mcp: JSON.stringify(
      {
        mcpServers: {
          "boomer-index": {
            type: "http",
            url: `${origin}/api/public/mcp`,
          },
        },
      },
      null,
      2,
    ),
  };
}

function DocsTopNav() {
  return (
    <header className="paper-nav-bar sticky top-0 z-40 pt-[env(safe-area-inset-top)] backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2 sm:px-4">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-xs py-0.5 font-display text-lg font-extrabold tracking-[-0.02em] text-foreground transition hover:text-ember"
          >
            <img
              src="/favicon.svg"
              alt=""
              width={24}
              height={24}
              className="size-6 shrink-0 rounded-md"
            />
            <span>
              Boomer <span className="text-ember">Index</span>
            </span>
          </Link>
          <Link
            to="/"
            className="hidden items-center gap-1 rounded-xs px-2 py-1 text-xs font-medium text-muted-foreground transition hover:text-foreground sm:inline-flex"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Leaderboard
          </Link>
          <Link
            to="/compare"
            className="hidden items-center gap-1 rounded-xs px-2 py-1 text-xs font-medium text-muted-foreground transition hover:text-foreground sm:inline-flex"
          >
            <ArrowLeftRight className="size-3.5" aria-hidden="true" />
            Compare
          </Link>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="paper-btn hidden items-center gap-1 rounded-sm px-2.5 py-1 font-mono text-[11px] text-foreground transition sm:inline-flex"
          >
            OpenAPI 3.1 <ExternalLink className="size-3" aria-hidden="true" />
          </a>
          <a
            href="/llms.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="paper-btn hidden items-center gap-1 rounded-sm px-2.5 py-1 font-mono text-[11px] text-foreground transition sm:inline-flex"
          >
            llms.txt <ExternalLink className="size-3" aria-hidden="true" />
          </a>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

function DocsHeroInputs({
  rawDomain,
  rawCompareDomain,
  onDomainChange,
  onCompareChange,
}: {
  rawDomain: string;
  rawCompareDomain: string;
  onDomainChange: (next: string) => void;
  onCompareChange: (next: string) => void;
}) {
  return (
    <section className="paper-frontpage rounded-2xl p-5 sm:p-7">
      <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
        <BookOpen className="size-3.5" aria-hidden="true" /> Open-Source Public API &amp; Spec
      </p>
      <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight sm:text-4xl">
        Developer Docs &amp; Scoring Methodology
      </h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Grounded across {PUBLIC_SOURCE_COUNT} independent public sources with zero vendor
        questionnaires or infrastructure probing. Every API endpoint, SVG badge, RSS/JSON threat
        feed, and MCP tool is zero-auth, CORS-enabled, and strictly read-only or live passive checks
        — never spending paid credits.
      </p>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-foreground">
          Primary test domain
          <input
            type="text"
            value={rawDomain}
            onChange={(e) => onDomainChange(e.target.value)}
            placeholder="stripe.com"
            className="paper-well mt-1 h-10 w-full rounded-sm px-3 font-mono text-xs text-foreground focus:border-foreground focus:outline-none"
          />
        </label>
        <label className="text-xs font-medium text-foreground">
          Secondary / compare domain
          <input
            type="text"
            value={rawCompareDomain}
            onChange={(e) => onCompareChange(e.target.value)}
            placeholder="paypal.com"
            className="paper-well mt-1 h-10 w-full rounded-sm px-3 font-mono text-xs text-foreground focus:border-foreground focus:outline-none"
          />
        </label>
      </div>
    </section>
  );
}

function EndpointResultPreview({ result, specPath }: { result: LiveTryState; specPath: string }) {
  if (result.error) {
    return (
      <div className="mt-3 rounded-lg border border-border bg-background p-2.5">
        <p className="font-mono text-[11px] text-cooked">{sanitizeText(result.error, 400)}</p>
      </div>
    );
  }
  if (result.previewUrl) {
    return (
      <div className="mt-3 rounded-lg border border-border bg-background p-2.5">
        <div className="space-y-1.5">
          <p className="font-mono text-[10px] text-muted-foreground">
            HTTP {result.status ?? 200} · SVG preview
          </p>
          <img
            src={result.previewUrl}
            alt={`Live preview of ${specPath}`}
            className="max-h-52 w-auto max-w-full rounded border border-border"
          />
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-lg border border-border bg-background p-2.5">
      <div className="space-y-1">
        <p className="font-mono text-[10px] text-muted-foreground">
          HTTP {result.status ?? 200}
          {typeof result.durationMs === "number" ? ` · ${result.durationMs}ms` : ""}
        </p>
        <pre className="max-h-56 overflow-auto font-code text-[11px] leading-relaxed text-muted-foreground">
          {sanitizeRawPreview(result.bodyText, 20_000)}
        </pre>
      </div>
    </div>
  );
}

function EndpointExplorerSection({
  origin,
  domain,
  compareDomain,
  tryResults,
  copiedId,
  onRun,
  onCopy,
}: {
  origin: string;
  domain: string;
  compareDomain: string;
  tryResults: Record<string, LiveTryState>;
  copiedId: string | null;
  onRun: (spec: EndpointSpec) => void;
  onCopy: (id: string, value: string) => void;
}) {
  return (
    <section aria-labelledby="api-explorer-heading" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="api-explorer-heading"
          className="font-display text-2xl font-bold tracking-[-0.015em]"
        >
          Interactive Endpoint Explorer ({ENDPOINTS.length})
        </h2>
        <p className="font-mono text-xs text-muted-foreground">
          CORS <code className="text-foreground">*</code> · No API key required
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {ENDPOINTS.map((spec) => {
          const builtPath = spec.buildPath(domain, compareDomain);
          const fullUrl = `${origin}${builtPath}`;
          const result = tryResults[spec.id];
          const isLive = spec.tag === "Passive DNS" || spec.tag === "Live free";
          const copied = copiedId === `ep-${spec.id}`;
          return (
            <article
              key={spec.id}
              className="paper-clipping flex flex-col justify-between rounded-sm p-4"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge variant="invert" size="xs" className="font-mono font-bold">
                    {spec.method}
                  </Badge>
                  <Badge
                    variant={isLive ? "success-outline" : "outline"}
                    size="xs"
                    className={isLive ? "font-mono" : "bg-muted font-mono text-muted-foreground"}
                  >
                    {spec.tag}
                  </Badge>
                </div>
                <h3 className="mt-2 font-mono text-sm font-bold text-foreground">{spec.path}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{spec.summary}</p>
                <p className="mt-2 truncate rounded-xs border border-border/70 bg-background/70 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
                  {builtPath}
                </p>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={result?.loading}
                  onClick={() => onRun(spec)}
                  className="paper-btn-ink inline-flex min-h-8 items-center gap-1.5 rounded-xs px-3 py-1 text-xs font-semibold transition disabled:opacity-50"
                >
                  {result?.loading ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="size-3" aria-hidden="true" />
                  )}
                  Try live
                </button>
                <button
                  type="button"
                  onClick={() => onCopy(`ep-${spec.id}`, fullUrl)}
                  className="paper-btn inline-flex min-h-8 items-center gap-1 rounded-xs px-2.5 py-1 font-mono text-[11px] text-foreground transition hover:border-ember"
                >
                  {copied ? (
                    <Check className="size-3 text-fresh" aria-hidden="true" />
                  ) : (
                    <Copy className="size-3" aria-hidden="true" />
                  )}
                  {copied ? "Copied" : "Copy URL"}
                </button>
              </div>

              {result && !result.loading && (
                <EndpointResultPreview result={result} specPath={spec.path} />
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

const SNIPPET_TABS: ReadonlyArray<[SnippetLang, string]> = [
  ["curl", "cURL"],
  ["typescript", "TypeScript"],
  ["python", "Python"],
  ["action", "GitHub Action"],
  ["mcp", "MCP Config"],
];

function QuickstartSnippetsSection({
  snippetLang,
  snippets,
  copiedId,
  onLangChange,
  onCopy,
}: {
  snippetLang: SnippetLang;
  snippets: Record<SnippetLang, string>;
  copiedId: string | null;
  onLangChange: (lang: SnippetLang) => void;
  onCopy: (id: string, value: string) => void;
}) {
  const copied = copiedId === `lang-${snippetLang}`;
  return (
    <section aria-labelledby="quickstart-heading">
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2
                id="quickstart-heading"
                className="font-display text-xl font-bold tracking-[-0.015em]"
              >
                Quickstart Code Snippets
              </h2>
              <p className="text-xs text-muted-foreground">
                Drop Boomer Index verification into CI pipelines, scripts, or coding agents.
              </p>
            </div>
            <div className="paper-well flex flex-wrap gap-1 rounded-sm p-1">
              {SNIPPET_TABS.map(([lang, label]) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => onLangChange(lang)}
                  className={`rounded-xs px-2.5 py-1 text-xs font-semibold transition ${
                    snippetLang === lang
                      ? "paper-btn text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative mt-4">
            <button
              type="button"
              onClick={() => onCopy(`lang-${snippetLang}`, snippets[snippetLang])}
              className="paper-btn absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-xs px-2.5 py-1 font-mono text-[11px] font-medium text-foreground hover:border-ember"
            >
              {copied ? (
                <Check className="size-3 text-fresh" aria-hidden="true" />
              ) : (
                <Copy className="size-3" aria-hidden="true" />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
            <pre className="paper-well overflow-x-auto rounded-sm p-4 pr-24 font-code text-xs leading-relaxed text-muted-foreground">
              {snippets[snippetLang]}
            </pre>
          </div>
        </FramePanel>
      </Frame>
    </section>
  );
}

function McpToolsSection({ origin }: { origin: string }) {
  return (
    <section aria-labelledby="mcp-ref-heading">
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2
                id="mcp-ref-heading"
                className="font-display text-xl font-bold tracking-[-0.015em]"
              >
                Streamable HTTP MCP Tools ({MCP_TOOLS.length})
              </h2>
              <p className="text-xs text-muted-foreground">
                Endpoint: <code className="font-mono text-foreground">{origin}/api/public/mcp</code>{" "}
                · JSON-RPC 2.0
              </p>
            </div>
            <Code2 className="size-5 text-ember" aria-hidden="true" />
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {MCP_TOOLS.map((tool) => (
              <div key={tool.name} className="paper-clipping rounded-xs p-3.5">
                <p className="font-mono text-xs font-bold text-ember">{tool.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">{tool.description}</p>
              </div>
            ))}
          </div>
        </FramePanel>
      </Frame>
    </section>
  );
}

function PublicMetricsProofSection() {
  return (
    <section aria-labelledby="public-proof-heading">
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
                <ShieldCheck className="size-3.5" aria-hidden="true" /> Public-Signal Proof
              </p>
              <h2
                id="public-proof-heading"
                className="mt-1 font-display text-xl font-bold tracking-[-0.015em]"
              >
                Why Public Metrics ({PUBLIC_SOURCE_COUNT} Verified Sources)
              </h2>
            </div>
            <span className="font-mono text-xs text-muted-foreground">
              Green dot = live $0 check
            </span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PUBLIC_METRICS_GUARANTEES.map((g) => (
              <div key={g.id} className="paper-clipping rounded-xs p-3.5">
                <p className="font-sans text-xs font-bold text-foreground">{g.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{g.detail}</p>
              </div>
            ))}
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PUBLIC_SIGNAL_CATEGORIES.map((cat) => {
              const items = PUBLIC_SIGNAL_SOURCES.filter((s) => s.category === cat.id);
              return (
                <div key={cat.id} className="paper-clipping rounded-xs p-3.5">
                  <p className="font-sans text-xs font-bold text-foreground">{cat.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{cat.summary}</p>
                  <ul className="mt-2.5 flex flex-wrap gap-1.5">
                    {items.map((src) => (
                      <li key={src.id}>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={src.description}
                          className="inline-flex items-center gap-1 rounded border border-border bg-background/80 px-2 py-0.5 font-mono text-[11px] text-foreground transition hover:border-ember hover:text-ember"
                        >
                          <span>{src.name}</span>
                          {src.liveFreeCheck && (
                            <span
                              className="text-fresh"
                              title="Verified live at 0 credits via /api/public/v1/signals"
                            >
                              •
                            </span>
                          )}
                          <ExternalLink className="size-2.5 opacity-60" aria-hidden="true" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </FramePanel>
      </Frame>
    </section>
  );
}

function MethodologySpecSection() {
  return (
    <section aria-labelledby="methodology-spec-heading">
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
                <ShieldCheck className="size-3.5" aria-hidden="true" /> Deterministic Scoring Spec
              </p>
              <h2
                id="methodology-spec-heading"
                className="mt-1 font-display text-xl font-bold tracking-[-0.015em]"
              >
                <span className="font-mono">{CURRENT_METHOD_VERSION}</span> Weighting &amp;
                Guardrails
              </h2>
            </div>
            <div className="flex flex-wrap gap-2 font-mono text-xs">
              <a
                href="/.well-known/security.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-muted-foreground hover:border-ember hover:text-foreground"
              >
                security.txt <ExternalLink className="size-3" aria-hidden="true" />
              </a>
              <a
                href="https://github.com/steventt07/boomer-index"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-muted-foreground hover:border-ember hover:text-foreground"
              >
                GitHub Source <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            </div>
          </div>

          <section
            id="v10"
            aria-labelledby="v10-heading"
            className="paper-clipping mt-5 scroll-mt-24 space-y-2 rounded-xl p-4 text-sm leading-relaxed text-muted-foreground"
          >
            <h3 id="v10-heading" className="font-display text-lg font-bold text-foreground">
              {CURRENT_METHOD_ANNOTATION.title}
            </h3>
            <p>
              <strong>Higher = more cooked (0 = fresh, 100 = fully cooked).</strong> Company
              reports, rankings and default automated checks use {CURRENT_METHOD_SHORT} (
              <code>{CURRENT_METHOD_VERSION}</code>). {CURRENT_METHOD_ANNOTATION.description} The v9
              automatic incident minimum has been retired. Confirmed direct incidents add 10, 30 or
              55 security points depending on impact. Each contribution halves every 365 days and
              expires after 1,825 days. A report under review remains visible in the incident watch.
            </p>
            <p>
              <strong>Review pending &amp; thin evidence.</strong> Scorecards with unreviewed recent
              SEC 8-K Item 1.05 filings (5y), direct breach reports (3y), or 3+ overdue/undated CISA
              KEVs replace the cooked verdict with <code>Incident review pending</code> (
              <code>reviewPending</code>, <code>reviewPendingReasons</code>). Scorecards with fewer
              than 3 scored pillars carry <code>thinEvidence: true</code>.
            </p>
            <p>
              <strong>Limited evidence.</strong> A reviewed Form 10-K can establish eligibility when
              a matched issuer describes a control it has implemented. A filing by itself earns no
              credit. The security metric keeps all 35 control points until separate evidence
              supports a disclosure program, certifications or a trust center. The same weights and
              CI threshold apply. The score API identifies the source in{" "}
              <code>result.annualControl</code>.
            </p>
            <p>
              The default policy holds scores above 60, incomplete reports and confirmed active
              critical incidents. Set <code>blockBreached=true</code> to also enforce the five-year
              incident rule, including earlier v9 flags. To disable the active hold explicitly, set{" "}
              <code>blockActiveCritical=false</code>. Use <code>failOnUnscored=true</code> to block
              domains entirely absent from a stack audit.
            </p>
            <p>
              Read <code>result.score</code> and <code>result.methodVersion</code> from the score
              API. <code>evidence.metricStates</code> distinguishes scored, provisional, partial and
              absent (none) records. Earlier scorecards keep their original calculation until
              refreshed.
            </p>
            <p>
              <strong>Limited sample.</strong> One or two verified release dates contribute at most
              2.33% or 4.67% respectively (7/3% per dated fix). Without dates we measure the share
              of verified issues still open, up to 1.17% per issue and 2.33% total (one third of the
              7% base weight). If fewer than half the sample is usable, multiply that weight by
              twice the usable fraction. A fixed version confirms patch availability only. Research
              claims and advisory dates alone cannot establish a fix.
            </p>
          </section>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2.5 pr-4 font-semibold">Pillar</th>
                  <th className="py-2.5 pr-4 font-mono font-semibold">Base weight</th>
                  <th className="py-2.5 pr-4 font-semibold">Verified sources</th>
                  <th className="py-2.5 font-semibold">Deterministic rules</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {METHODOLOGY_ROWS.map((row) => (
                  <tr key={row.pillar} className="align-top">
                    <td className="py-3 pr-4 font-semibold text-foreground">{row.pillar}</td>
                    <td className="py-3 pr-4 font-mono font-bold text-ember">{row.weight}</td>
                    <td className="py-3 pr-4 text-muted-foreground">{row.sources}</td>
                    <td className="py-3 text-muted-foreground">{row.rules}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-xs text-muted-foreground">
            <strong className="text-foreground">Missing metrics, 2× cap &amp; percentile rank.</strong>{" "}
            Weights are fixed (
            <span className="font-mono">24% / 24% / 20% / 8% / 6.4% / 6.4% / 5.6% / 5.6%</span>). Tool
            tiers is 24% base weight but currently <code className="font-mono">No data</code> pending
            a within-category benchmark source. Rate of change always produces a score (unknown
            halves count as 100). Unscored metrics with sources show{" "}
            <code className="font-mono">Partial evidence</code>. Those without evidence show{" "}
            <code className="font-mono">No data</code>. Neither contributes points. After
            reserving any limited sample weight, available weights scale proportionally up to{" "}
            <strong className="text-foreground">2× base weight</strong> per non-security pillar
            (Rate of change caps at <strong className="text-foreground">40%</strong>, Agentic
            readiness at <strong className="text-foreground">16%</strong>), and any overflow routes
            back to Security posture. Missing Security posture makes the report{" "}
            <strong className="text-foreground">Incomplete</strong>. Displayed v10.10 scores are
            computed at read time as the 0–100 percentile rank among complete v10.10 companies
            (ties share average position; raw weighted scores stay stored in{" "}
            <code className="font-mono">rawScore</code> and score history).
          </p>
        </FramePanel>
      </Frame>
    </section>
  );
}

function DocsPage() {
  const [rawDomain, setRawDomain] = useState("stripe.com");
  const [rawCompareDomain, setRawCompareDomain] = useState("paypal.com");
  const [snippetLang, setSnippetLang] = useState<SnippetLang>("curl");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [tryResults, setTryResults] = useState<Record<string, LiveTryState>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const domain = normalizePublicDomain(rawDomain) ?? "stripe.com";
  const compareDomain = normalizePublicDomain(rawCompareDomain) ?? "paypal.com";
  const origin =
    typeof window !== "undefined"
      ? window.location.origin.replace(/\/+$/, "")
      : "https://boomerindex.com";

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedId(id);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopiedId(null), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const runEndpoint = async (spec: EndpointSpec) => {
    const path = spec.buildPath(domain, compareDomain);
    setTryResults((prev) => ({
      ...prev,
      [spec.id]: { loading: true, format: spec.format },
    }));

    if (spec.format === "svg") {
      setTryResults((prev) => ({
        ...prev,
        [spec.id]: {
          loading: false,
          status: 200,
          format: "svg",
          previewUrl: `${path}${path.includes("?") ? "&" : "?"}_t=${Date.now()}`,
        },
      }));
      return;
    }

    const start = performance.now();
    try {
      const response = await fetch(path);
      const durationMs = Math.round(performance.now() - start);
      if (!response.ok) {
        const errorText = await response.text();
        setTryResults((prev) => ({
          ...prev,
          [spec.id]: {
            loading: false,
            status: response.status,
            durationMs,
            format: spec.format,
            bodyText: formatEndpointResponse(errorText, spec.format),
          },
        }));
        return;
      }
      const bodyText = formatEndpointResponse(await response.text(), spec.format);
      setTryResults((prev) => ({
        ...prev,
        [spec.id]: {
          loading: false,
          status: response.status,
          durationMs,
          format: spec.format,
          bodyText,
        },
      }));
    } catch (error) {
      setTryResults((prev) => ({
        ...prev,
        [spec.id]: {
          loading: false,
          format: spec.format,
          error: error instanceof Error ? error.message : "Request failed",
        },
      }));
    }
  };

  const snippets = buildDocsSnippets(origin, domain, compareDomain);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <DocsTopNav />
      <main className="mx-auto max-w-5xl space-y-10 px-4 py-8 sm:px-6 sm:py-10">
        <DocsHeroInputs
          rawDomain={rawDomain}
          rawCompareDomain={rawCompareDomain}
          onDomainChange={setRawDomain}
          onCompareChange={setRawCompareDomain}
        />
        <EndpointExplorerSection
          origin={origin}
          domain={domain}
          compareDomain={compareDomain}
          tryResults={tryResults}
          copiedId={copiedId}
          onRun={(spec) => void runEndpoint(spec)}
          onCopy={(id, val) => void copyText(id, val)}
        />
        <QuickstartSnippetsSection
          snippetLang={snippetLang}
          snippets={snippets}
          copiedId={copiedId}
          onLangChange={setSnippetLang}
          onCopy={(id, val) => void copyText(id, val)}
        />
        <McpToolsSection origin={origin} />
        <PublicMetricsProofSection />
        <MethodologySpecSection />
      </main>
    </div>
  );
}
