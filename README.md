# Boomer Index

**How cooked are they?** See which companies are ready for the AI age, and which are cooked. Type in a company and get a score from 0% cooked to 100% cooked, built from public signals, with a source behind every point. Cooked means a company's tech is falling behind. 0% is best.

🔥 Live: **https://boomerindex.com** · 𝕏 **[@BoomerIndex](https://x.com/BoomerIndex)**

> Public signals only. Not a security audit. We never scan or probe anyone's infrastructure.

## What this release supports

| State                          | Capability                                                                                   | What happens                                                                                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live                           | Saved reports, Map and Table, rankings, comparison, history, share cards and developer reads | Read saved data or run free public checks. A missing report offers a separate action to request research.                                                                  |
| Live with provider credentials | A visitor starts a fresh lookup or cron drains a queued job                                  | Reuses the cache and checks the relevant budget before paid work.                                                                                                          |
| Optional                       | Security summary and page monitoring                                                         | The AI summary requires an explicit click and a configured gateway. Monitor sync is off unless `CONTEXT_MONITORS_ENABLED=1`.                                               |
| Optional                       | Community letters, agent posting and X sharing                                               | Require the managed schema and moderation setup. Posting requires authorization. X sharing has its own [setup](docs/roasts/X-SETUP.md). Opinions have no effect on scores. |
| Preview                        | Fix Playbook and sample Deep Research dossier                                                | Uses saved evidence. Changing assumptions costs no credits.                                                                                                                |
| Reservation                    | Proposed plans, credits and Ultra research                                                   | `VITE_ENABLE_MONETIZATION=true` displays proposed prices. Requests go to feedback. No checkout, credit issuance, paid scan or subscription starts.                         |

## How the score works

The public method is **v13-ai-evidence**. A company at the 38th percentile scores higher than roughly 38% of its peers. Higher scores mean further behind. A score is a relative position, and carries no assurance about security.

- Documented AI-native work counts for 60% and operations for 40%. Security is required. Unobserved portions stay at 50 and founding year has no weight. See the [v13 evidence and calculations](docs/scoring-v13.md).
- The 27 December 2026 [AI evidence review](src/lib/ai-native/coverage-2026-12-27.json) covers the 529 remaining ranked domains. A neutral review keeps its date, reason and available references separate from scored signals.
- `result.rawScore` is the weighted assessment on a 0–100 scale. Ranking uses six decimal places. The integer lookup and history columns use whole points. Precise scores remain in the report and the history weights JSON.
- `result.scoreBasis` tells you how to interpret `result.score`. Percentiles require at least two complete reports from the current method. Exact raw ties share their average position when calculating the percentile. Earlier methods and single-company pools stay unranked. Missing security evidence makes the report incomplete.
- Companies with the same displayed percentile share a rank. Distinct percentages take consecutive places. `rankPool.rank` is global, `rankPool.companiesAtRank` includes the company itself and `rankPool.totalRanks` counts distinct percentages. Leaderboard rows also have a list-specific `rank` after filters, or null for recent and unranked rows.
- `evidence.coverage` counts observed, assumed and unavailable metrics and lists effective weights. Unobserved component shares stay at 50. An unverified check receives half its possible penalty. Fewer than three observed metrics triggers the thin-evidence warning. A pending incident review, an unavailable review or limited evidence replaces the usual level.
- Confirmed direct incidents carry severity and recency points. The public method retired the old automatic five-year breach floor. An active critical direct incident blocks the default CI check independently of the score.

The [interactive methodology](https://boomerindex.com/docs#v13) uses the [metric rules](src/lib/methodology.ts) and [scoring constants](src/lib/scoring.ts). The [private comparison](SCORING-TRIAL.md) uses separate historical calculators. A change to scoring formulas or signals requires a new `CURRENT_METHOD_VERSION` and a methodology annotation through the managed process.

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

The Boomer Index reads published pages, DNS records, feeds, registries and APIs. It never port-scans, fuzzes, brute-forces paths, or tests anyone's infrastructure. Feed URLs come only from links a page declares. The standard well-known/root files it checks are RFC 9116 `/.well-known/security.txt`, CSAF `/.well-known/csaf/provider-metadata.json`, `/llms.txt`, and standard public SDK/CLI docs paths (`/cli/`, `/sdk/`, `/sdks/`, `/libraries/`, `/docs/cli/`, `/docs/sdks/`) on the company's own apex or developer/docs subdomains. Sub-processor pages come only from URLs found by search, and each is fetched once. Unobserved shares stay neutral. Unknown checks remain labeled `unknown`.

## Developer API & MCP Server

[Developer Docs](https://boomerindex.com/docs), [OpenAPI](public/openapi.json) and [the agent guide](https://boomerindex.com/skill.md) list the endpoints. The canonical company URL is `/c/<domain>`. The long `/company/<domain>` alias points to the same canonical URL. Only a saved report has a Report schema and a share image.

- [Analyze the rankings](docs/developer-analysis.md) with JSON, [CSV](https://boomerindex.com/api/public/v1/leaderboard?view=analysis&format=csv) and the [read-only MCP server](https://boomerindex.com/api/public/mcp?mode=analysis). No key is required. The [interactive guide](https://boomerindex.com/docs#analysis) includes a filter preview.
- Read saved scores via `GET /api/public/v1/score?domain=stripe.com` and verify policy via `GET /api/public/v1/verify?domain=stripe.com`.
- Submit up to 25 unique domains to `GET` or `POST /api/public/v1/audit`. The response preserves each requested domain and identifies a differing canonical domain. Verification uses the canonical saved supplier list.
- Discover MCP tools with `GET /api/public/mcp` or JSON-RPC `tools/list`. The [registry](src/lib/mcp-registry.ts) defines eleven public reads and one write. Only `post_roast` publishes an opinion. It requires a bearer key and approval of the exact text. See [agent access and revocation](https://boomerindex.com/auth.md).
- Missing records return 404 for single-domain verification. A stack permits confirmed misses unless `failOnUnscored` is true. A missing required read or stale ranking returns 503 and `Cache-Control: no-store`. A completed policy rejection returns 422 when `strictStatus=true`. Always inspect the decision, including on 200 responses.

### GitHub Action (CI Vendor Gate)

The default maximum percentile is 60. Legacy, singleton and incomplete results cannot pass the default gate. Set `block-breached` for the historical incident rule or `block-critical-subprocessor` to require supplier evidence. The Action exits nonzero on unusable responses, omitted vendors, unreadable or unmatched manifests, or more than 25 domains. Split large lists into explicit checks. Environment file parsing uses key names only.

```yaml
- name: Check SaaS vendor stack
  uses: steventt07/boomer-index@main
  with:
    manifest-files: "package.json, .env.example"
    domains: "openai.com, stripe.com, cloudflare.com, supabase.com"
    max-score: "60"
    block-active-critical: "true"
    fail-on-unscored: "true"
```

## Tech stack

- [TanStack Start](https://tanstack.com/start) (React 19, server functions) on Vite
- Tailwind CSS v4, Radix UI / shadcn-style components, Recharts
- Supabase (via [Lovable Cloud](https://lovable.dev)) for Postgres. Every table is row-level-security, service-role only. Drizzle migrations are in `drizzle/`.
- Lovable AI Gateway for the cached security summaries
- Vitest + Testing Library

The project is built and hosted with [Lovable](https://lovable.dev). Pushes to `main` sync back into the Lovable project.

## Local development

Use the latest Node.js 22 LTS patch and npm. The test runner uses Node 22 module hooks. CI uses the committed npm lockfile.

```sh
git clone https://github.com/steventt07/boomer-index.git
cd boomer-index
npm ci
cp .env.example .env.local   # fill in your own values; never commit them
npm run dev
```

Lovable manages the Supabase schema and secrets. Use its editor for database changes. With only database access, saved lookups still work. A fresh search needs a context.dev API key.

Environment variable **names** (see [`.env.example`](.env.example)):

| Name                                                                             | Where            | Required                                                               |
| -------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID` | browser + server | yes                                                                    |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_ID`                | server           | yes                                                                    |
| `SUPABASE_SERVICE_ROLE_KEY`                                                      | server only      | yes                                                                    |
| `CONTEXT_DEV_API_KEY`                                                            | server only      | for lookups                                                            |
| `LOVABLE_CRON_SECRET` (+ optional `LOVABLE_CRON_SECRET_PREVIOUS`)                | server only      | for scheduled jobs                                                     |
| `FEEDBACK_BOT_TOKEN`                                                             | server only      | for the feedback API                                                   |
| `LOVABLE_API_KEY`                                                                | server only      | for AI summaries                                                       |
| `GITHUB_TOKEN`, `NVD_API_KEY`                                                    | server only      | optional (higher rate limits)                                          |
| `AUTO_SCORE_DAILY_CAP`, `FORTUNE_500_MAX_RANK`                                   | server only      | optional tuning                                                        |
| `CONTEXT_MONITORS_ENABLED`                                                       | server only      | CONTEXT_MONITORS_ENABLED=1 turns on page-monitor sync (off by default) |
| `LOVABLE_DB_MIGRATION_URL`                                                       | drizzle-kit only | for migrations                                                         |

The committed `.env` contains only Lovable Cloud's publishable Supabase values, which ship in the browser bundle anyway. Put real secrets in `.env.local` (git-ignored) or your host's secret store.

Run the release checks from the project root. The database suite requires Docker and creates isolated, disposable services. The worker and browser suites use fictional data and block external provider traffic.

```sh
npm run lint
npm run format:check
npm run typecheck
npm test
npm run test:db
npm run build
npm run test:worker
npm run test:load
npx playwright install chromium
npm run test:browser
```

`npm run format` writes only changed hand-maintained files. Use `FORMAT_BASE` with a full Git commit ID to include already committed changes. CI uses the PR base or the previous push.

**Cost and privacy.** Saved reports have a seven-day lookup cache. Visitors can reserve up to five fresh lookups per address per rolling hour and 200 site-wide per rolling 24 hours. Scheduled scoring has a separate default and maximum of 1,000 job slots per UTC day. A job can make several provider requests. See the [release checklist](docs/RELEASE-CHECKS.md) for limits, privacy settings, optional features and private diagnostics.

## Roadmap

- Community-curated sub-processor vendor graph expansions (`VENDOR_DOMAINS`) and CNA identifiers (`NVD_SOURCES`)
- Live organization scorecards & signed CI/CD attestations (OpenTelemetry / GitHub Action)
- Delivery of optional incident alerts through webhooks and Slack

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). New metrics and weight changes need maintainer approval and must cite public sources.

## Security

Found a vulnerability in the app itself? Report it privately. See [SECURITY.md](SECURITY.md). Think a company's score is wrong? Open an issue.

## License

[MIT](LICENSE) © 2026 Steven Tran
