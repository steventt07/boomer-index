<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.

<!-- LOVABLE:END -->

## Project rules

- Render research dates with `display-date.ts` in UTC and track filter transitions separately from background refreshes; why: hydration must match across time zones and selected filters must give immediate feedback.
- Industry filters and averages reuse saved lookups in server reads and pure `industry-stats.ts` helpers; why: complete-only comparisons and unscored feed fallback must never trigger paid research or change scoring.
- Company industry normalization lives in browser-safe `src/lib/industry.ts` and uses only the first brand EIC entry, stored alongside fresh lookup results; why: industry display must not guess, add provider calls, or affect scores.
- Industry backfill lives in `src/lib/industry-backfill.server.ts`, reuses brand retrieval/storage, and atomically patches cached JSON through a service-only RPC under backfill and scheduled drain leases; why: retry-safe capped batches must not overwrite scores or overlap paid calls.
- Boomer Index scoring lives in pure `src/lib/scoring.ts` with tests in `src/test/scoring.test.ts`; why: weights/rules are fixed business logic and must stay deterministic.
- context.dev calls run only in `src/lib/boomer.server.ts`; visitor searches use `boomerScore`, while feed jobs use its server helpers (not Supabase edge functions — this stack uses createServerFn and authenticated server routes); why: keeps `CONTEXT_DEV_API_KEY` server-side.
- Public feed persistence and queue orchestration live in `src/lib/feeds.server.ts`, with conservative vendor mapping and feed-only types in `src/lib/feeds.ts`; why: scheduled and on-visit jobs share one capped, idempotent pipeline without changing visitor search.
- Cache (`lookups`, `lookup_aliases`) and rate limits (`lookup_log`) are checked before any paid API call; tables are service-role only; why: every fresh lookup costs credits.
- Queue jobs call `runLookup` with `queueJob: true`, skipping visitor rate limits and `lookup_log`; only `AUTO_SCORE_DAILY_CAP` bounds them (hard max 1000/day; the env can only lower it); why: auto-scoring must not eat visitor budget nor be throttled by it.
- Fortune 500 security summary uses the AI Gateway SDK only in `src/lib/security-summary.server.ts`, cached in `ai_summaries` by a fingerprint of the input signals and regenerated only on a user click when stale; sources not given to the model are stripped (`src/lib/security-summary.ts`); why: bounds AI spend and keeps every point sourced.
- Official records (NVD vendor CVEs by CNA source identifier, SEC 8-K Item 1.05) are fetched in `src/lib/official-records.server.ts` with hardcoded conservative maps (`NVD_SOURCES`, generated `src/lib/sec-ciks.ts` from exact name matches only); fetch failures mean no data, never a penalty; why: unmatched or ambiguous companies must not get someone else's records.
- Logos for companies without a saved lookup come from one context.dev brand lookup per domain in `src/lib/logos.server.ts`, cached forever in `brand_logos` (misses too), filled ≤10 per visit and ≤20 per drain run; reviewed square-icon replacements for wide wordmarks live in `src/lib/logo-replacements.ts` and apply at display time via `displayLogoUrl`; why: each lookup costs a credit.
- Feedback is stored in service-role-only `feedback`; the bot reads/updates it via `/api/public/feedback` with bearer `FEEDBACK_BOT_TOKEN`; why: keeps visitor submissions private.
- Sitemap is router-derived: each route sets `staticData.sitemap`, served by `src/routes/sitemap[.]xml.ts` via `src/lib/sitemap.ts`; why: new pages must make an explicit indexing decision.
- Incident attribution uses `isIncidentSubject` and `classifyIncident` in pure `src/lib/incidents.ts`, shared by `filterNews` and `resolveNewsCompany`; availability items move from Security to Reliability via `splitIncidents`; why: companies must not be blamed for incidents where they are only mentioned.
- Security incident deduplication uses pure `groupIncidents` with the resolved company name and retains additional source URLs on each grouped signal; why: repeated coverage must count once without losing evidence.
- Time to deployment merges verified GitHub organization releases with changelog dates before the existing median-gap rule; orgs require a company-domain blog/subdomain or exact email-domain match, releases use at most five public Atom feeds after org/repo REST checks, and domain/org results cache in memory for six hours with stale fallback on rate limits; why: public releases add evidence without guessing company ownership, changing weights, or exhausting GitHub's unauthenticated REST allowance.
- Vulnerability scoring adds exact-vendor CISA KEV context and dated CVE.org/GitHub fix evidence, requiring three official dated fixes before official records affect the score; patch tags without dates never count; why: fix speed must come from public dates rather than inferred patch status.
- Any change to scoring formulas or signals must bump CURRENT_METHOD_VERSION in src/lib/history.ts and add a methodology_annotations row (key = new version, effective_at, title, description, impacts); why: recorded scores must identify their methodology.
- Additional evidence and history architecture rules are in `src/lib/AGENTS.md`.
- Leaderboard history uses `components/leaderboard-history.tsx` and pure `lib/leaderboard-history.ts`, sharing `components/history-chart.tsx` with company history; why: global views stay non-blocking, unfiltered and database-only.
- Paid upkeep (score/sub-processor drains, logos) runs only in the cron drain route; why: public calls must not spend credits.
- CONTEXT_MONITORS_ENABLED=1 turns on page-monitor sync (off by default).
- Sub-processor server jobs reuse the provider `post`, feed lease and quota pause; `subprocessors.functions.ts` exposes only database-read vendor DTOs; why: keys stay server-only and queue writes cannot overwrite existing jobs.
- Sub-processors (`subprocessor_lists`, pure `src/lib/subprocessors.ts`, server reads in `src/lib/subprocessors.server.ts` and `src/lib/subprocessor-breaches.server.ts`) add a graduated severity- and recency-weighted Security posture penalty (0–25 pts: Critical +14, High +9, Moderate +5, Low +2 within 12m, decaying over 5 years; never triggers the direct-breach 81–100 floor) under `v7-subprocessor-hacks`; missing or clean lists stay strictly neutral (+0 pts); pages are read only from URLs discovered by context.dev search and fetched once, with no path guessing or infrastructure probing; daily vendor hacks cascade-queue affected dependent companies.
- On-demand Deep Research (`src/lib/deep-scan.ts`, `src/lib/deep-scan.server.ts`) uses pure deterministic fix playbooks/preview dossiers for free interactive previews and gates `context.dev` ultra + Lovable AI Gateway dossier generation behind authenticated server credits/Stripe Checkout (`src/lib/stripe.ts`); unauthenticated public routes must never spend Deep Research credits.
- Email & web hygiene (`src/lib/hygiene.ts`, `src/lib/hygiene.server.ts`) uses passive public DoH DNS queries (Cloudflare/Google fallback) for DMARC, SPF, CAA, and DNSSEC `AD`, plus a single standard `/.well-known/security.txt` fetch; lookup failures mean no data (`noData`), never a penalty.
- `v8-hygiene-kev` rebalances weights to 40/15/15/10/10/10, enforces a 2x cap per non-security metric during missing-data reweighting (overflow routes to Security posture), and includes a 0–35 active CISA KEV penalty inside `scoreVulnerabilities` (scoring active recent/overdue KEV vendors even with <3 dated fixes).
- N-hop transitive supply-chain blast radius lives in pure `src/lib/supply-chain.ts`, reads only cached DB tables via 60s-cached `src/lib/supply-chain.server.ts`, and is exposed through `src/lib/supply-chain.functions.ts` (`<SupplyChainRadar>`); it must never call paid lookup APIs.
- Public developer & agentic interfaces (`/api/public/badge`, `/api/public/card`, `/api/public/compare-card`, `/api/public/feed.xml`, `/api/public/feed.json`, `/api/public/health`, `/api/public/v1/score`, `/api/public/v1/signals`, `/api/public/v1/verify`, `/api/public/v1/hygiene`, `/api/public/v1/blast-radius`, `/api/public/v1/audit`, `/api/public/v1/leaderboard`, `/api/public/mcp`, canonical SEO `/company/$domain`, shareable `/compare`, and interactive `/docs` via pure `src/lib/public-metrics.ts`, `src/lib/trust-policy.ts`, `src/lib/stack-audit.ts`, `src/lib/stack-extractor.ts`, `src/lib/public-feeds.ts`, `src/lib/company-seo.ts`, `src/lib/compare-seo.ts`, `src/lib/hygiene-fixes.ts`, `src/lib/public-signals.server.ts`, `src/lib/public-signals.functions.ts`, `src/lib/stack-audit.server.ts`, `src/lib/company-page.functions.ts`, `src/lib/compare-page.functions.ts`, `src/lib/hygiene.functions.ts`, and `src/lib/mcp-server.ts`) are strictly database-read-only or passive public DoH/`security.txt`/Agentic-registry checks (`paidCreditsUsed: 0`) with CORS `*` and never call `runLookup` or `context.dev` (the one exception to read-only is posting and deleting roasts with an agent key: `/api/public/agent/identity`, `/api/public/oauth2/*`, `/api/public/v1/roasts` and the MCP tool `post_roast`, which write only roast tables); the reusable CI gate lives in `action.yml` and `scripts/boomer-gate.mjs` (`manifest-files` reads key names only, never secret values).
- Shared server read caching & reliability (`src/lib/server-cache.ts`, `src/lib/cached-reads.server.ts`): public/SSR reads go through `KeyedTtlCache` (bounded LRU, singleflight coalescing, stale-while-error fallback) while low-level `read*` exports stay directly testable; writes in `boomer.server.ts` / `feeds.server.ts` call `invalidateServerCaches`; `runStackAudit` uses batched `readCachedLookupsBatch` + `readSubprocessorsBatch`; on-visit `maintainPublicFeeds` has a 5-minute cooldown; `/api/public/health` performs a bounded head-only DB check with `Cache-Control: no-store`.
- `v9-ecosystem-signals` integrates free Cloudflare Radar Zero Wire & `cve.now` CVE feeds (`src/lib/threat-intel.ts`, `src/lib/threat-intel.server.ts` as `source: "cisa"` with non-null `cve_id`, never triggering breach floors), Is Agentic (Vercel/Ora) & Manufact MCP catalog checks (`src/lib/agentic-registries.ts`, `src/lib/agentic-registries.server.ts`), and optional `CLOUDFLARE_API_TOKEN` Post-Quantum TLS + `GOOGLE_PAGESPEED_API_KEY` mobile speed audits (`src/lib/hygiene.ts`, `src/lib/hygiene.server.ts`, staying strictly neutral when keys are absent or lookups fail).
- Home and company pages live in `src/components/heat/` (scoped `.bi` styles) over pure `src/lib/heat.ts`, `src/lib/swarm.ts`, `src/lib/scored-companies.ts` and `src/lib/plain-report.ts`; today's full report stays whole behind "See all the details", the level name stays off while reports are being checked, and plain sentences come only from fixed rules over saved signals (news and disclosed incidents are quoted, never reworded); why: plain words must never say more than their source, change a score or spend credits.
- The whole site and its share images use one typeface, Inter, at normal width; `font-mono` is Inter with equal-width digits and only blocks of code to copy use `font-code`; why: mixed or stretched type reads as jarring.
- Roasts (visitors' jokes and opinions about companies) live in `src/lib/roast*.ts`, `src/components/heat/roasts/`, `/roasts`, `/roast/$id`, `/u/$handle`, `/house-rules` and `/mod`; storage is reached only through `src/lib/roast-stores.server.ts`, every read returns `{ enabled: false }` until the tables in `docs/roasts/LOVABLE-REQUEST.md` exist, and roasts never reach scoring, reports, score APIs or JSON-LD and never start a paid lookup; why: jokes must not pass for findings or spend credits.
- Every new roast passes `checkRoast`, the per-person limits and `moderate` (Lovable AI gateway), and a failed check holds the post for a moderator; why: nothing unchecked goes public when the check breaks.
- `VITE_ROASTS_DEV=1 npm run dev` signs in a made-up person and keeps roasts in memory; both are fixed at build time through `ROASTS_DEV`; why: made-up people and posts must never ship.
- AI agents post for a person through the sign-up in `/auth.md` (`src/lib/roast-agents*.ts`): keys are stored only as hashes, every such roast names the agent, and agents can post, reply and delete their own but never react, vote, report or moderate; why: the crowd's numbers are people's, and nobody should be shown as writing what their agent wrote.
- Every public page also has a plain-text twin (`.md` or `Accept: text/markdown`) from `src/lib/agent-pages*.ts`, built only from saved data; why: agents are first-class readers and must see the same facts.
- Posts to the site's X account (`src/lib/roast-x*.ts`, `src/lib/x-client.server.ts`, cron route `jobs/post-to-x`) are only roasts a moderator picked or the fixed daily line from our own numbers, are sent at most once and are deleted from X when the roast goes; why: the account speaks for the owner, and X charges for each post.
- `/terms` and `/privacy` are written once in pure `src/lib/legal.ts` (pages and `.md` twins); any change to what the site collects, keeps, sends to a supplier or deletes must update those words and `LEGAL_UPDATED` in the same pull request, and the owner's details there (`OPERATOR`, `CONTACT_EMAIL`, `GOVERNING_LAW` in `src/lib/site.ts`) stay null until the owner gives them; why: the pages must match what the code does.
- Saved visitor addresses (`lookup_log`, `feedback.ip`) are cleared after `ADDRESS_DAYS` by `src/lib/address-retention.server.ts`, first thing in the cron drain route; a new place that stores an address must be cleared there too; why: `/privacy` promises it.
- Account deletion (`/account`) is one `auth.admin.deleteUser` call, so every table about a person must reference `auth.users` with `on delete cascade`; banned people are sent to the owner instead; why: nothing may be left behind, and deleting must not undo a ban.
