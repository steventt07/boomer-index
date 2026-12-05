# Boomer Index feeds and auto-score queue

- [x] Add service-role storage for live feed items, queue state, leases, and the persisted daily cap.
- [x] Implement conservative CISA ingest and optional low-cost news ingest without changing visitor search or scoring.
- [x] Implement capped queue draining through the existing lookup pipeline, scheduled jobs, and a stale on-visit hook.
- [x] Add the deduplicated “Recently breached / vulnerable” feed beside the existing board and reuse cached breakdowns.
- [x] Add focused rule tests; verify the live CISA-only flow with no key and no fake companies.
- [x] Verify a real lookup and reopen its saved breakdown from a populated score row.

# Fortune 500 coverage

- [x] Add the public Fortune 500 reference list (rank, company, domain) as code, no scores in it.
- [x] Add service-role coverage reads and rank-ordered queueing that reuses the existing capped drain.
- [x] Add the Fortune 500 section to the page with coverage, scored rows, and cached-breakdown clicks.
- [x] Add rule tests for status classification, coverage counts, and queue selection.
- [ ] Verify the live section after the full Fortune 500 run lands; blocked on full queue completion (31 of 500 scored at the latest check).
- [x] Logo + favicon
- [x] OpenSea-style data display (lists/cards)

# GitHub release evidence

- [x] Replace per-repo REST release calls with cached public Atom feeds and rate-limit fallback.
- [x] Parse and verify GitHub organizations, repositories, and releases conservatively.
- [x] Merge GitHub release dates with changelog evidence without changing deployment rules or weights.
- [x] Add focused tests and verify the public GitHub fetch and app build.

# Dated vulnerability fix evidence

- [x] Add exact-match CISA KEV records with a shared six-hour public-catalog cache.
- [x] Parse CVE.org and GitHub fix dates conservatively and merge them into vulnerability scoring.
- [x] Add source links, page copy, focused tests, and live public-source verification.

# Company industry — step 1

- [x] Add nullable industry storage and index without backfill.
- [x] Normalize the first provider EIC entry and persist it with fresh lookup results.
- [x] Show industry on the score page, including Uncategorized for older results.
- [x] Run industry and regression tests and verify fresh and saved results on mobile.
- Industry filters and backfill are outside this step.

# Company industry — step 2

- [x] Reuse brand retrieval and industry normalization for unchecked saved lookups only.
- [x] Add capped, three-at-a-time backfill with retryable failures and quota stops.
- [x] Patch cached industry atomically and run after scheduled draining under leases.
- [x] Test backfill and callback behavior and verify one real saved result.
- Industry UI filters are outside this step.

# Company industry — step 3

- [x] Add server-side leaderboard/feed industry filters and tiny row labels.
- [x] Show complete-company industry averages and counts without hiding categories.
- [x] Test grouping and input validation, verify populated desktop/mobile flows, and commit.

# Industry filter review

- [x] Review desktop/mobile menus, delayed selection, reset, empty states, and saved rows.
- [x] Fix tap targets, selection feedback, accessible labels, and time-zone hydration.
- [x] Run regression tests, recheck screenshots and browser errors, and commit.

# Security incident deduplication

- [x] Group incident coverage by dates and content without changing weights or other metrics.
- [x] Show additional source links and verify real saved evidence locally on desktop/mobile; all 242 tests pass. Save without publishing.

# Incident deduplication follow-up

- [x] Handle exact dates, date-span starts, whole-month/year ranges, and unknown ranges.
- [x] Use conservative per-kind group counts; all 250 tests pass. Save without publishing.

# Vendor CSAF evidence — part 1

- [x] Add pure provider, index, advisory, and dated-fix helpers with unit tests.
- [x] Add the optional vulnerability summary hook without changing weights or formulas.
- [x] All 262 tests and preview checks pass; commit without publishing, with network integration deferred to part 2.

# Vendor CSAF evidence — part 2

- [x] Add the supplied capped, cached reader and wire parallel official records with dated-evidence precedence.
- [x] All 268 tests and preview checks pass; Siemens public feed verified (25 advisories, 16 dated fixes); commit without publishing.

# Score history — slice 1

- [x] Add private daily history and methodology annotation tables with service-role-only access.
- [x] Add pure snapshot, change, methodology, composite, and mover helpers without research calls.
- [x] Run all 282 tests and verify service-only access; commit without publishing, with recording jobs and UI deferred to later slices.

# Score history — slice 2

- [x] Add non-blocking fresh-score recording and DB-only daily snapshots in the existing scheduled job, without reseeding.
- [x] Add paginated public history reads and method carry/restatement logic.
- [x] All 300 tests pass, including recording failures, daily guards, pagination and database-only behavior; real public reads verified against 88 seed rows and four annotations; commit without publishing.

# Score history — slice 3a

- [x] Add domain-keyed company history badges, inline chart, UTC started note and methodology markers using existing tokens.
- [x] All 308 tests pass; real saved history verified on desktop/mobile, empty/error reads hide quietly, and fresh-result presentation checked with research blocked; commit without publishing.

# Sub-processors — slice 1

- [x] Add private list storage, with no changes to scoring or history.
- [x] Add pure vendor normalization, list parsing, URL filtering, summaries and saved-result flags; all 368 tests and preview build checks pass; commit without publishing.
- [x] Apply revised path/host-only URL filtering and scored-vendor-only zero-breach wording; all 375 tests and preview build checks pass; commit without publishing or touching history.

# Score history — slice 3b

- [x] Add global composite, real-only movers and stored methodology changelog with shared chart presentation.
- [x] All 382 tests and preview build checks pass; real global reads verified on desktop/mobile, delayed/error reads stay quiet, and industry filters leave global views unchanged; commit without publishing.
- Mover navigation verified with a test-only fixture from saved company details and recorded impacts; real movers correctly stay empty until seven-day baselines exist.

# Sub-processors — slice 2

- [x] Extend legal-suffix normalization and the Elasticsearch identity alias.
- [x] Add capped discovery, HTTPS reading/scrape fallback, safe persistence and retry/lease orchestration.
- [x] Add idempotent major-vendor queueing and public database-only reads; wire maintenance without changing history.
- [x] All 432 tests and preview build checks pass; private access verified, no paid live validation or seed data added; commit without publishing.
