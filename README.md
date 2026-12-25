# Boomer Index

**How cooked are they?** See which companies are ready for the AI age, and which are cooked. Type in a company and get a score from 0% cooked to 100% cooked, built from public signals, with a source behind every point. Cooked means a company's tech is falling behind. 0% is best.

🔥 Live: **https://boomerindex.com** · 𝕏 **[@BoomerIndex](https://x.com/BoomerIndex)**

> Public signals only. Not a security audit. We never scan or probe anyone's infrastructure.

## Incident scoring and default checks

The public score and default CI policy use **v10.10-rank-rate-of-change**. The default gate holds incomplete scorecards, scores above 60 and reviewed active critical incidents. It keeps the urgent hold independent of the number. The [30-day comparison](SCORING-TRIAL.md) continues privately against v9.

V10.10 adds the **Rate of change** metric at **20%** (50/50 average of shipping acceleration over distinct UTC release days in the last 90 days vs the 90 days before and pre-AI vs post-AI founding era `>= 2022` from `context.dev` company search; unknown halves score `100`, never `No data`), rebalances base weights to **Tool tiers 24% / Security 24% / Rate of change 20% / Agentic 8% / Hygiene 6.4% / Deployment 6.4% / Vulnerabilities 5.6% / Reliability 5.6%**, and displays the final Boomer Index score at read time as each complete v10.10 company's **0–100 percentile rank** among all complete v10.10 companies (ties share their average rank position; `rawScore` is stored and shown on reports and in history).

V10.9.4 counts `unknown` **Agentic readiness** checklist checks with their full penalty (same as `not_found`, over all five checks totaling 100; `unknown` remains distinct in data and APIs, and `No data` applies only when there are no checklist checks and no Is Agentic report), scans fetched `llms.txt` files for company-owned SDK/CLI links, and probes company developer/docs hosts (`/cli/`, `/sdk/`, `/sdks/`, `/libraries/`, `/docs/cli/`, `/docs/sdks/`) before recording SDK/CLI `not_found` or `unknown` (storing `sdkDocsUrl` in discovery summaries). Weights were 30/30/10/8/8/7/7.

V10.9.3 adds the **Tool tiers** metric at **30%** (currently **No data**, 0% used weight, pending a within-category benchmark source) and rebalances base weights to **Security posture 30%**, **Agentic readiness 10%**, **Email & web hygiene 8%**, **Time to deployment 8%**, **Vulnerabilities fixed 7%**, and **Reliability 7%** (Agentic caps at 20% under the 2× missing-metric cap; limited-sample remediation caps scale to the 7% Vulnerabilities weight).

V10.9.2 rebalances base weights to **Security posture 45%**, **Agentic readiness 15%**, and 10% each for Hygiene, Vulnerabilities, Deployment, and Reliability (Agentic caps at 30% under the 2× missing-metric cap), keeping all v10.9.1 Agentic checklist splits and scoring fixes.

V10.9.1 rebalances the **Agentic readiness** checklist to MCP 35, Public API 25, OpenAPI 15, SDK/CLI 15, and `llms.txt` 10 (keeping base weights 40/20/10/10/10/10), excludes `unknown`/blocked checks from both numerator and denominator (`>=2` completed checks required, else Is Agentic fallback or No data), adds verified company aliases, rejects forum/community false positives and topic-only SDK matches, stops APIs.guru absence from marking Public API absent, fixes `visitedHosts` redirect poisoning, and scales limited-sample remediation caps to the 10% Vulnerabilities weight.

V10.9 raised **Agentic readiness** from 10% to 20% and lowered **Email & web hygiene** and **Vulnerabilities fixed** from 15% to 10% (Security stays 40%). Agentic checks `llms.txt` (on apex, developer/docs hosts, and verified owned alternate domains) and official SDKs/CLIs, and supports developer-host Is Agentic scans when stronger than a weak apex report.

V10.8 added [limited-sample remediation](src/lib/remediation.ts) on top of the paired calculation. Scorecards distinguish **Partial evidence** from **No data**, including saved assessments. The score API exposes `evidence.metricStates` with `scored`, `provisional`, `partial` and `none`. Original scores and version labels remain in place until a fresh assessment.

V10.3 added vendor security-advisory fix dates inside Vulnerabilities fixed and one site-map lookup to find status pages, changelogs, and API/OpenAPI/MCP docs, alongside v10.2 reviewed incidents, overdue/undated CISA KEVs, **Incident review pending**, **Thin evidence** (<3 scored metrics), and [reviewed annual disclosures](src/lib/annual-controls.server.ts) (**Limited evidence**). Existing CI thresholds apply.

## What it does

- **Company lookup.** Enter a name or domain (e.g. `okta.com` or `Okta`) to get a score ("38% cooked"), a level ("Plugged In"), and one card per metric that shows its score, the weight it actually used, and the sourced signals behind it. A signal without a source link is dropped.
- **Leaderboard.** Saved scores, with industry filters and averages, cohort views (Fortune 500, AI Labs, YC companies), score histograms, and a CSV export.
- **Daily Hacks Radar.** A feed of recently reported incidents, built from Have I Been Pwned, SEC Form 8-K Item 1.05 filings, and attributed security-press RSS.
- **Score history.** A daily chart for each company with 1D/1W/1M/All changes, plus an index-wide composite line, 7-day movers, and a changelog of methodology versions so you can tell a method change from a real move.
- **Sub-processors and supply chains.** Supplier incidents are shown separately. Explore direct and indirect dependencies on the supply chain map. Use the optional critical supplier check for CI.
- **Open APIs, Live README Badges & MCP Server.** Zero-auth, cached-DB-only endpoints for live README badges (`/api/public/badge`), JSON scorecards (`/api/public/v1/score`), CI/procurement trust verification (`/api/public/v1/verify`), N-hop blast radius queries (`/api/public/v1/blast-radius`), OpenAPI 3.1 (`/openapi.json`), `llms.txt`, and a Stateless Streamable HTTP MCP server (`/api/public/mcp`).
- **Deep Research & Work Credits.** Spreadjam-style monitoring plans (`0` credits for scheduled tracking and breach alerts) and on-demand Work Credit packs for `context.dev ultra` deep research dossiers, Claim Ledgers, and Fix Playbooks.
- **Extras.** Compare mode, share cards, interactive Fix Playbook simulator & Markdown export, a command palette, dark mode, and an AI-written summary of sourced security signals across the scored Fortune 500 companies. The summary is cached and regenerated only on click when it goes stale.

"Cooked" is the scale. These are the levels on it: 🚀 Frontier, fresh (0–20%) · 🔌 Plugged In, warming up (21–40%) · ☎️ On Hold, simmering (41–60%) · 📧 Reply All, burning (61–80%) · 📠 Boomer, fully cooked (81–100%). The score is an index, so "38% cooked" is a place on the scale, not a measured share. "Boomer" and "cooked" describe a company's technology, never people.

## How the score works

The current method is `v10.10-rank-rate-of-change`. Higher = more cooked (0 = fresh, 100 = fully cooked). Displayed scores are percentile-ranked at read time among complete `v10.10` companies (`rawScore` stays stored and shown on reports and in history). The [v10 calculation](src/lib/scoring-v10.ts) uses the [shared metric and weighting logic](src/lib/scoring.ts). See the [paired scoring tests](src/test/scoring-v10.test.ts) for examples.

| Metric                | Base weight | What it looks at                                                                                                                                                                                                                                                                  |
| --------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tool tiers            | 24%         | Currently **No data** (0% used weight) pending a within-category benchmark source; excluded and reweighted across the available metrics.                                                                                                                                          |
| Security posture      | 24%         | Disclosure programs, certifications and trust transparency contribute up to 35 points. Confirmed direct incidents add 10, 30 or 55 points depending on impact. The contribution halves every 365 days, expires after 1,825 days and is capped at 65 across incidents.             |
| Rate of change        | 20%         | 50/50 average of shipping acceleration (distinct UTC release days in last 90d vs prior 90d from changelog & GitHub releases) and pre-AI vs post-AI founding year (`>= 2022` via `context.dev`). Unknown halves count as 100 (always scored, never `No data`).                       |
| Email & web hygiene   | 6.4%        | Passive public DNS-over-HTTPS (`DMARC`, `SPF`, `CAA`, `DNSSEC` AD bit) and RFC 9116 `/.well-known/security.txt` checks. Lower penalties reflect strict anti-spoofing and active disclosure files.                                                                                 |
| Vulnerabilities fixed | 5.6%        | Verified open share and median fix delay across dated releases (`>=3` dated fixes, blended with `25 + kevPenalty` when >50% unknown). Overdue or undated CISA KEVs with `<3` dated fixes score `clamp(25 + kevPenalty)` before any limited-sample fallback.                         |
| Time to deployment    | 6.4%        | Measured release cadence from dated changelog entries and verified GitHub org releases. Shipping faster counts as fresher.                                                                                                                                                        |
| Reliability           | 5.6%        | Sourced notable outages in the last 2 years, from web research, news, and the feed a company's status page declares. Publishing a status page earns a credit.                                                                                                                     |
| Agentic readiness     | 8%          | Checklist over all five checks (`100 × (1 − found / 100)`; MCP 35, Public API 25, OpenAPI docs 15, official SDK/CLI 15 including docs-host & `llms.txt` checks, `llms.txt` 10) blended 65/35 with Is Agentic (apex or stronger developer-host report; missing report not blended). Unknown items stay labeled `unknown` and count against the score. |

**Limited samples.** One or two dated fixes can contribute up to 1.87% or 3.73% of the total (5.6/3% per dated fix). Without dates, a verified open share contributes up to 0.93% per verified status and 1.87% overall (1/3 of the 5.6% base weight). When less than half the sample is usable, multiply the cap by twice the usable fraction. The other metrics share the remaining weight.

**Missing data & 2× cap.** Tool tiers is 24% base weight but currently reports **No data** pending a within-category benchmark source. Rate of change always scores (unknown halves = 100). Unscored metrics show **Partial evidence** when they have citations and **No data** when empty. Both have zero weight. Remaining metrics scale up proportionally to sum to 100%, capped at **2×** each non-security metric's base weight (Rate of change caps at 40%, Agentic at 16%; overflow flows back to Security posture). Every card shows the weight it actually used.

**Rank-based spread.** After computing the weighted `rawScore` (with confirmed-breach floor applied to `rawScore`), every complete `v10.10` company's displayed score is computed at read time as `round(100 * averageRankPosition / (n - 1))` across all complete `v10.10` companies (ties share average rank position; lowest = 0, highest = 100; if `n < 2`, `rawScore` is shown). Older-method rows stay excluded from the rank pool and keep their saved score with a `Refresh to v10.10` prompt. History charts continue recording `rawScore`.

**Incomplete.** If Security posture has no data, the company gets no number. It's marked **incomplete**, and any other metrics are still shown.

**Incident policy.** V10 retires the automatic five-year score floor. Set `block-breached: "true"` to also enforce five-year incident flags, including legacy flags. Set `block-active-critical: "false"` to opt out of the independent urgent hold. Domains with no saved record are governed separately by `fail-on-unscored`.

**Methodology changes.** Any change to formulas or signals bumps `CURRENT_METHOD_VERSION` and adds a `methodology_annotations` row, so history charts mark the shift.

## Data sources

All reads are public. Server-side code calls them; the browser never does.

- **[context.dev](https://context.dev)** (server-side, key in secrets): brand lookup, web research answers, news search, and web search/scrape for sub-processor lists and changelogs
- **Public DNS & RFC 9116**: Cloudflare/Google DNS-over-HTTPS (`_dmarc` TXT, apex SPF TXT, CAA, DNSSEC AD bit) and `/.well-known/security.txt`
- **CISA Known Exploited Vulnerabilities** catalog
- **NVD** (vendor CVEs) and **CVE.org** records
- **Vendor CSAF advisories**: provider metadata found through the BSI CSAF lister, a few known provider URLs, or the standard `/.well-known/csaf/` discovery file
- **OSV**, **GitHub Security Advisories**, **FIRST EPSS**
- **SEC EDGAR**: 8-K Item 1.05 cybersecurity filings
- **Have I Been Pwned**: the public breach catalog
- **Disclose.io** program list and the **FedRAMP** marketplace data
- **GitHub**: public org, repo and release data
- **APIs.guru** and the **MCP Registry**
- Security press RSS: BleepingComputer, The Hacker News, SecurityWeek, Krebs on Security, DataBreaches.net
- Company status-page and changelog feeds, only where the page itself declares them

### Public signals only, no scanning or probing

The Boomer Index reads published pages, DNS records, feeds, registries and APIs. It never port-scans, fuzzes, brute-forces paths, or tests anyone's infrastructure. Feed URLs come only from links a page declares. The standard well-known/root files it checks are RFC 9116 `/.well-known/security.txt`, CSAF `/.well-known/csaf/provider-metadata.json`, `/llms.txt`, and standard public SDK/CLI docs paths (`/cli/`, `/sdk/`, `/sdks/`, `/libraries/`, `/docs/cli/`, `/docs/sdks/`) on the company's own apex or developer/docs subdomains. Sub-processor pages come only from URLs found by search, and each is fetched once. A failed or missing whole metric counts as no data, never as a penalty; within the Agentic checklist, `unknown` items remain labeled `unknown` and count against the checklist score. It doesn't name and shame either: scores are evidence, not insults.

## Developer API & MCP Server

All public developer endpoints read **only** from cached database records (`lookups`, `subprocessor_lists`, `feed_items`) and never spend API credits:

- **Canonical company report pages**: `GET https://boomerindex.com/company/<domain>` (SSR + dynamic OG card + Schema.org JSON-LD; also shareable `?stack=<domains>#developers` audit permalinks)
- **Shareable head-to-head VS comparison**: `GET https://boomerindex.com/compare?a=openai.com&b=anthropic.com` · `GET /api/public/compare-card?a=openai.com&b=anthropic.com`
- **Interactive API Explorer & Methodology Docs**: `GET https://boomerindex.com/docs`
- **Live SVG badge & scorecard image**: `GET /api/public/badge?domain=stripe.com` · `GET /api/public/card?domain=stripe.com&theme=light`
- **Cached scorecard JSON**: `GET https://boomerindex.com/api/public/v1/score?domain=stripe.com`
- **Free live passive DNS & `security.txt` audit**: `GET https://boomerindex.com/api/public/v1/hygiene?domain=stripe.com` (zero paid credits, returns exact DNS/`security.txt` remediation snippets)
- **CI/CD & Procurement Policy Gate**: `GET https://boomerindex.com/api/public/v1/verify?domain=stripe.com&maxScore=60&blockActiveCritical=true`
- **Batch Stack Auditor**: `GET` / `POST https://boomerindex.com/api/public/v1/audit` (up to 25 vendor domains, shared sub-processor concentration, Markdown & SVG export)
- **Syndicated Daily Hacks feeds**: `GET /api/public/feed.xml` (RSS 2.0) · `GET /api/public/feed.json` (JSON Feed v1.1)
- **Research Dataset Export**: `GET https://boomerindex.com/api/public/v1/leaderboard?limit=100`
- **Transitive Supply-Chain Blast Radius**: `GET https://boomerindex.com/api/public/v1/blast-radius?vendor=cloudflare.com&hops=4`
- **Stateless Streamable HTTP MCP Server**: `POST https://boomerindex.com/api/public/mcp` (JSON-RPC 2.0, 6 tools including `check_domain_hygiene`) · Discovery: `GET https://boomerindex.com/api/public/mcp`
- **Discovery specs**: [`public/openapi.json`](public/openapi.json) (`https://boomerindex.com/openapi.json`) · [`public/llms.txt`](public/llms.txt) (`https://boomerindex.com/llms.txt`)

### GitHub Action (CI Vendor Gate)

```yaml
- name: Check SaaS vendor stack
  uses: steventt07/boomer-index@main
  with:
    manifest-files: "package.json, .env.example"
    domains: "openai.com, stripe.com, cloudflare.com, supabase.com"
    max-score: "60"
    block-active-critical: "true"
```

## Tech stack

- [TanStack Start](https://tanstack.com/start) (React 19, server functions) on Vite
- Tailwind CSS v4, Radix UI / shadcn-style components, Recharts
- Supabase (via [Lovable Cloud](https://lovable.dev)) for Postgres. Every table is row-level-security, service-role only. Drizzle migrations are in `drizzle/`.
- Lovable AI Gateway for the cached security summaries
- Vitest + Testing Library

The project is built and hosted with [Lovable](https://lovable.dev). Pushes to `main` sync back into the Lovable project.

## Local development

You need Node.js 20+ and npm (a `bun.lock` is also included).

```sh
git clone https://github.com/steventt07/boomer-index.git
cd boomer-index
npm install
cp .env.example .env.local   # fill in your own values; never commit them
npm run dev
```

The app needs a Supabase project with the migrations in `drizzle/migrations/` applied. Lookups need a context.dev API key, and without one the UI shows "Backend not configured yet."

Environment variable **names** (see [`.env.example`](.env.example)):

| Name                                                                             | Where            | Required                      |
| -------------------------------------------------------------------------------- | ---------------- | ----------------------------- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID` | browser + server | yes                           |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_ID`                | server           | yes                           |
| `SUPABASE_SERVICE_ROLE_KEY`                                                      | server only      | yes                           |
| `CONTEXT_DEV_API_KEY`                                                            | server only      | for lookups                   |
| `LOVABLE_CRON_SECRET` (+ optional `LOVABLE_CRON_SECRET_PREVIOUS`)                | server only      | for scheduled jobs            |
| `FEEDBACK_BOT_TOKEN`                                                             | server only      | for the feedback API          |
| `LOVABLE_API_KEY`                                                                | server only      | for AI summaries              |
| `GITHUB_TOKEN`, `NVD_API_KEY`                                                    | server only      | optional (higher rate limits) |
| `AUTO_SCORE_DAILY_CAP`, `FORTUNE_500_MAX_RANK`                                   | server only      | optional tuning                                                        |
| `CONTEXT_MONITORS_ENABLED`                                                       | server only      | CONTEXT_MONITORS_ENABLED=1 turns on page-monitor sync (off by default) |
| `LOVABLE_DB_MIGRATION_URL`                                                       | drizzle-kit only | for migrations                                                         |

The committed `.env` contains only Lovable Cloud's publishable Supabase values, which ship in the browser bundle anyway. Put real secrets in `.env.local` (git-ignored) or your host's secret store.

Useful scripts: `npm test`, `npm run lint`, `npm run build`.

**Cost guards.** Each fresh lookup costs paid API credits, so results are cached for 7 days. Fresh lookups are limited to 5 per IP per hour and 200 per day across the site. Queued auto-scoring is capped at 500 a day.

## Roadmap

- Community-curated sub-processor vendor graph expansions (`VENDOR_DOMAINS`) and CNA identifiers (`NVD_SOURCES`)
- Live organization scorecards & signed CI/CD attestations (OpenTelemetry / GitHub Action)
- Real-time webhook / Slack breach alerts built on the Spreadjam zero-credit monitoring foundation

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). New metrics and weight changes need maintainer approval and must cite public sources.

## Security

Found a vulnerability in the app itself? Report it privately. See [SECURITY.md](SECURITY.md). Think a company's score is wrong? Open an issue.

## License

[MIT](LICENSE) © 2026 Steven Tran
