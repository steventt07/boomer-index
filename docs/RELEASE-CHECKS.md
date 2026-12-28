# Boomer Index release checks

Use Node 22 and the commands in the [README](../README.md). CI runs the same suites. The database tests create a disposable Postgres and REST service. The worker and browser fixtures intercept external requests. Use only fictional records for these checks. A successful local run does not establish the settings of a deployed host.

## Before enabling scheduled research

1. Set server secrets in Lovable. Keep schema and generated clients under Lovable management. Confirm a recent authenticated drain and daily snapshot. Public health checks only report database reachability.
2. Choose `AUTO_SCORE_DAILY_CAP` explicitly. Omitted and blank values use the hard maximum of **1,000** queued score reservations per UTC day. Decimal digits only. Zero or an invalid value pauses new score jobs. Above-limit values clamp to 1,000. A reservation is consumed even if research or storage fails.
3. Verify the effective cap and its source with an authenticated **GET** to `/api/public/jobs/drain-score-queue`. Supply the existing cron secret as a bearer token from the host’s secret store. Keep this endpoint private. It returns aggregate counts, timestamps and configuration state with caching disabled. A 503 means the read failed.
4. The scheduled **POST** attempts the daily snapshot and address expiry before the backfill check or paid queue. Each has its own lease. The drain allows up to 140 seconds including earlier work, with 180-second worker leases. The default research budget is 120 seconds per worker. Leave headroom in the host timeout. Scheduled work skips batches that no longer fit.
5. Compare the reservation count with the provider’s billing console. A job can use multiple requests. Logos, industry, monitors, feed enrichment and supplier work are separate from company slots. Setting the cap to zero does **not** disable all paid features. `RESEARCH_USAGE_LOG=1` records request categories, operations and HTTP statuses without query text or tokens. These are request counts. Use the provider’s statement for actual billed units. A scheduled 402 or 429 pauses scheduled provider work through the UTC day. Database-only tasks can continue.

## What to monitor

- Check `history.completeToday`, `ingest.ageSeconds` and `cleanup.ageSeconds` against the cron schedule. A null timestamp means no confirmed success. Investigate a missing daily snapshot or cleanup older than a day plus one cron interval. Repeat the authenticated run after fixing storage. Inserts preserve existing scored rows.
- Inspect `queue.oldestQueuedSeconds`, `stuckRunning`, `failedSaves` and `automaticScoring.pausedAt`. Investigate storage or permissions before requeuing a failed save. Compare the saved method and timestamp with the claim first. A successful save with an unconfirmed acknowledgment can be recovered from cache. A failed save may need fresh research. Do not bulk-retry on a provider pause.
- `worker.rankPool` and `worker.verificationHolds` describe the responding process. Check more than one instance after deployment. A failed required read must never authorize the gate. A policy rejection and a retryable 503 have different meanings.

## Shared developer reads

- Confirm that the service role alone can select `verified_worker_read_cache` and execute `worker_cache_revision`. The existing authenticated drain publishes blocks under its maintenance lease. Wait for the scheduled pass after a code change, a UTC day change or new evidence. Public traffic must never trigger a refresh of these stored blocks.
- A complete build has one analysis block, 128 company blocks plus one leaderboard block, and 32 history blocks. Compare the build and revision by bucket in `worker_read_cache`. Check one current slot per bucket through the verified view. Reading all payloads for monitoring wastes bandwidth and repeats the source checks.
- A change to the revision encoding invalidates previously published blocks. Check that the new function still tracks the complete primary keys, including the history date, and each source row’s transaction ID. The database suite also exercises changes inside one transaction and keys with delimiters. Check for valid replacement blocks before measuring a cold worker.
- Check [read timings](developer-analysis.md) on the standard and analysis leaderboards, one canonical scorecard, and company history. Check REST and MCP IDs, ties, review status, snapshot continuity and CSV row count. A cold `verified` read still makes a database round trip. Report sustained throughput separately from bursts and local fixture measurements.
- If `edge` reports `error`, inspect `edgeop` and check the next cache miss after one minute. A successful write alone does not establish a regional hit. Look for `regional` reads on a different worker. `verified` confirms the database tier independently of the optional hosting cache.
- On a missed or partial refresh, check the maintenance time budget and the logs for the affected bucket. New workers ignore obsolete builds, and the next scheduled pass can fill missing slots. If a rollback is needed, redeploy the previous application build. The additive cache schema can stay in place.

## History at scale

The chart reads daily totals and the dates needed for movers through the existing database connection. A cold worker tries server-side aggregation. If that capability is disabled or grouping would obscure a change back to an earlier method, it streams five columns using a date and domain cursor. This fallback reads the full archive once. Both paths retain a summary of closed dates for up to six hours and refresh today's rows separately. The daily snapshot reads yesterday and only searches earlier dates for missing companies.

The isolated database suite exercises 2,100 companies across 365 days with a 1,000-row limit. It checks row counts, method transitions, incomplete days and seven-day movers. Check cold latency on staging before release, especially if aggregation is unavailable. These reads require no schema or privilege changes.

## Visitor information and deletion

| Field                                                          | Purpose and access                                                                                                                                | Expiry                                                                                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lookup_log.ip`, timestamp and row ID                          | Service-only rolling limit of five fresh lookups per address per hour and 200 total per 24 hours. New writes use a keyed, purpose-specific token. | Scheduled cleanup deletes rows older than 30 days, including older plain addresses.                                                                            |
| `feedback.ip`                                                  | Separate keyed token for the five-per-hour submission limit. Excluded from the bot response.                                                      | Scheduled cleanup clears the field after 30 days, including older plain addresses.                                                                             |
| Feedback text, optional email, ID, timestamp and triage status | Responding to a submission and managing early-access requests. Available to the team and authorized triage bot.                                   | Kept until no longer needed or the visitor requests deletion through the form. Review and remove the submission separately from the automatic address cleanup. |

Tokens remain linkable within one purpose. Key rotation restarts the per-address counter. The site-wide count continues. Cleanup runs on the first successful scheduled pass after expiry. It does not govern backups or host logs. Check their retention separately.

On an approved staging host, verify `TRUST_FORWARDED_IP`. Its default of `1` requires the ingress to replace forwarded addresses with its own verified values. Use `0` if the host provides a direct address and does not guarantee replacement. Send fictional submissions from two controlled clients and compare counts only. Requests from one client should share a counter, and distinct clients should be separate. Unresolved addresses share one counter. Confirm cleanup with backdated fictional rows and verify the bot omits address tokens. Never copy secrets, visitor text, email addresses or address tokens to diagnostic logs.

## Optional features

- Monitor sync requires `CONTEXT_MONITORS_ENABLED=1` or `true`. `CONTEXT_MONITORS_DISABLED=1` overrides it. Confirm the webhook and quota before enabling.
- Check the [community schema and moderation setup](roasts/LOVABLE-REQUEST.md) on an approved sandbox before promoting posting. Test an approved fictional letter, removal and key revocation. Follow the [X checklist](roasts/X-SETUP.md) with delivery stubbed. Reconcile uncertain delivery before any manual retry.
- `VITE_ENABLE_MONETIZATION=true` exposes proposed pricing only. Check that the preview remains local and the reservation form saves feedback. Checkout, payments, credit issuance and paid Ultra research remain disabled.
- Preserve the [private trial export](../SCORING-TRIAL.md) before analysis. Report excluded observations and the actual capture window. Do not promote a different public scoring method without its annotation and review.
