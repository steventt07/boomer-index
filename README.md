# Boomer Index

**How cooked is their stack?** Type in a company and get a 0–100 score built from public signals, with a source behind every point. Higher means more cooked.

🔥 Live: **https://boomerindex.com** · 𝕏 **[@BoomerIndex](https://x.com/BoomerIndex)**

> Public signals only. Not a security audit. We never scan or probe anyone's infrastructure.

## What it does

- **Company lookup.** Enter a name or domain (e.g. `okta.com` or `Okta`) to get a score, a "cooked level", and one card per metric that shows its score, the weight it actually used, and the sourced signals behind it. A signal without a source link is dropped.
- **Leaderboard.** Saved scores, with industry filters and averages, cohort views (Fortune 500, AI Labs, YC companies), score histograms, and a CSV export.
- **Daily Hacks Radar.** A feed of recently breached companies, built from Have I Been Pwned, SEC Form 8-K Item 1.05 filings, and attributed security-press RSS.
- **Score history.** A daily chart for each company with 1D/1W/1M/All changes, plus an index-wide composite line, 7-day movers, and a changelog of methodology versions so you can tell a method change from a real move.
- **Sub-processors.** Where a company publishes a sub-processor list, breaches on those vendors add a graduated severity- and recency-weighted Security posture penalty (`0–25` pts). Clean or missing lists stay neutral (`+0` pts).
- **Deep Research & Work Credits.** Spreadjam-style monitoring plans (`0` credits for scheduled tracking and breach alerts) and on-demand Work Credit packs for `context.dev ultra` deep research dossiers, Claim Ledgers, and Fix Playbooks.
- **Extras.** Compare mode, share cards, interactive Fix Playbook simulator & Markdown export, a command palette, dark mode, and an AI-written summary of sourced security signals across the scored Fortune 500 companies. The summary is cached and regenerated only on click when it goes stale.

Cooked levels: 🥬 Fresh (0–20) · 🍞 Lightly toasted (21–40) · 🍲 Medium (41–60) · 🥩 Well done (61–80) · 🔥 Fully cooked (81–100).

## How the score works

The scoring logic is pure and deterministic. It lives in [`src/lib/scoring.ts`](src/lib/scoring.ts) and is tested in `src/test/scoring.test.ts`. The current methodology version is `v7-subprocessor-hacks` (`CURRENT_METHOD_VERSION` in `src/lib/history.ts`).

| Metric | Base weight | What it looks at |
| --- | --- | --- |
| Security posture | 45% | Disclosed incidents in the last 5 years, weighted by recency (0–65 pts), deduplicated across sources and including SEC 8-K Item 1.05 filings and HIBP breaches. Also a disclosure or bug-bounty program (0–13), SOC 2, ISO 27001 or FedRAMP (0–14), a public trust page (0–8), and sub-processor hack contagion (0–25 pts by severity and recency). |
| Vulnerabilities fixed | 15% | Share of recent CVEs (last 3 years) left unpatched, plus a penalty when the median time to fix is slow. Fix dates come from CVE.org, GitHub, OSV/GHSA and vendor CSAF advisories. Official-only scoring needs at least 3 dated fixes. CISA KEV and EPSS appear as context signals. |
| Time to deployment | 15% | Measured release cadence from dated changelog entries and verified GitHub org releases. Shipping faster counts as fresher. |
| Reliability | 15% | Sourced notable outages in the last 2 years, from web research, news, and the feed a company's status page declares. Publishing a status page earns a credit. |
| Agentic readiness | 10% | Whether there is a sourced public API, OpenAPI docs and an MCP server, checked against APIs.guru and the MCP Registry. |

**Missing data.** A metric with no sourced evidence shows **"No data"** and is dropped. The remaining metrics' weights are scaled up proportionally so they still add to 100%, and each card shows the weight it actually used.

**Incomplete.** If Security posture has no data, the company gets no number. It's marked **incomplete**, and any other metrics are still shown.

**Breach floor.** A confirmed breach or hack in the last 5 years puts the company in **Fully cooked**. The overall score is mapped into 81–100, and the other metrics still order companies within that band.

**Methodology changes.** Any change to formulas or signals bumps `CURRENT_METHOD_VERSION` and adds a `methodology_annotations` row, so history charts mark the shift.

## Data sources

All reads are public. Server-side code calls them; the browser never does.

- **[context.dev](https://context.dev)** (server-side, key in secrets): brand lookup, web research answers, news search, and web search/scrape for sub-processor lists and changelogs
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

The Boomer Index reads published pages, feeds, registries and APIs. It never port-scans, fuzzes, brute-forces paths, or tests anyone's infrastructure. Feed URLs come only from links a page declares. The one unlinked path it requests on a company's site is the standard CSAF discovery file (`/.well-known/csaf/provider-metadata.json`), which exists so advisories can be found. Sub-processor pages come only from URLs found by search, and each is fetched once. A failed or missing source counts as no data, never as a penalty. It doesn't name and shame either: scores are evidence, not insults.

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

| Name | Where | Required |
| --- | --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID` | browser + server | yes |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_ID` | server | yes |
| `SUPABASE_SERVICE_ROLE_KEY` | server only | yes |
| `CONTEXT_DEV_API_KEY` | server only | for lookups |
| `LOVABLE_CRON_SECRET` (+ optional `LOVABLE_CRON_SECRET_PREVIOUS`) | server only | for scheduled jobs |
| `FEEDBACK_BOT_TOKEN` | server only | for the feedback API |
| `LOVABLE_API_KEY` | server only | for AI summaries |
| `GITHUB_TOKEN`, `NVD_API_KEY` | server only | optional (higher rate limits) |
| `AUTO_SCORE_DAILY_CAP`, `FORTUNE_500_MAX_RANK` | server only | optional tuning |
| `LOVABLE_DB_MIGRATION_URL` | drizzle-kit only | for migrations |

The committed `.env` contains only Lovable Cloud's publishable Supabase values, which ship in the browser bundle anyway. Put real secrets in `.env.local` (git-ignored) or your host's secret store.

Useful scripts: `npm test`, `npm run lint`, `npm run build`.

**Cost guards.** Each fresh lookup costs paid API credits, so results are cached for 7 days. Fresh lookups are limited to 5 per IP per hour and 200 per day across the site. Queued auto-scoring is capped at 500 a day.

## Roadmap

Approved, not yet in code:

- **Rebalanced weights:** Security posture 40%, Email & web hygiene 15%, Vulnerabilities fixed 15%, Reliability 10%, Time to deployment 10%, Agentic readiness 10%.
- **Email & web hygiene** as a new metric covering DMARC, SPF and `security.txt`, from public DNS records and published files.
- **CISA KEV in the vulnerability score.** Actively exploited vulnerabilities would count toward the score, not just appear as context.
- **2x cap on reweighting.** When data is missing, no metric could count for more than double its base weight, and any overflow would go to Security posture.
- **Sub-processor risk** as an internal signal inside Security posture, once coverage is measured and a weight is approved.

Each of these will ship with a new methodology version and a history annotation.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). New metrics and weight changes need maintainer approval and must cite public sources.

## Security

Found a vulnerability in the app itself? Report it privately. See [SECURITY.md](SECURITY.md). Think a company's score is wrong? Open an issue.

## License

[MIT](LICENSE) © 2026 Steven Tran
