# Boomer Index scoring trial

Public scores and default checks use **v10.10-rank-rate-of-change**. The private trial compares `v9-ecosystem-signals` with `v10-incident-response`. Both arms use the [original six-metric rules and input adapter](src/lib/trial-v9/compare.ts) pinned to revision `a4423cd-v1`. Founding year and newer scoring rules remain outside both arms.

Historical writes may have used later scoring inputs. The [offline report](src/lib/trial-report.ts) excludes rows with missing or mismatched method, input revision or capture window. Inspect `excluded.count` and `excluded.dates` before interpreting results. An empty eligible set cannot establish a winner. Keep the original export unchanged and evaluate each window independently. No date range should be assumed usable without inspecting the export.

## How the annual evidence is reviewed

[The issuer register](src/lib/annual-controls.server.ts) binds an exact company domain and legal issuer to the SEC CIK, annual filing date, observed practice and citation. Each entry requires a review of an actual control in the issuer’s Form 10-K, such as recurring training or independent assessments. A filing index, risk warning, policy proposal or a similarly named company is insufficient. Verify the issuer again following a merger. Refresh these records before the 548-day age limit for a new calculation.

[The public scoring step](src/lib/control-review.server.ts) uses this evidence only when control evidence would be missing or a reviewed citation was excluded. The security metric keeps all 35 unverified control points (13 for disclosure, 14 for certifications, 8 for trust transparency). All other metrics and the existing missing-data rules are retained. The filing carries no incident penalty. A confirmed incident or active alert is independent. The API returns the source under `result.annualControl` and sets evidence confidence to limited.

Fresh public scores retain the annual control review and verified-source filtering. The original v9 and v10 pair is saved independently. Never infer a new score from evidence text in older snapshots.

## Public remediation fallback

[The remediation overlay](src/lib/remediation.ts) runs after the paired comparison and control review, including after the trial ends. Preserve existing lag, blended and KEV-only scores. For otherwise unscored remediation, count each CVE once.

- One or two dated releases use the normal verified open share and median lag penalty. The maximum weight per dated release is one third of the vulnerability metric’s base weight.
- With no dated fixes, score 100 times the open fraction of verified statuses. Require a recent explicit open record (within 30 days), an affirmative fixed version in the assigning authority's record, or published patched versions for every package in a verified repository advisory. Never infer lag from these statuses. An unresolved conflict contributes nothing. Cap each verified status at one sixth of the base weight and all statuses together at one third. With the current 5.6% weight these caps are roughly 0.93 and 1.87 percentage points.
- Multiply the applicable cap by the smaller of 1 and twice the share of the sample that contributed. Scale the other metrics' capped weights proportionally into the remaining space. Security is still mandatory.
- Numbered small samples are provisional. Partial evidence and no data are both unscored. No additional provider requests are made.

## Default policy and migration

The default maximum remains 60. Incomplete scores and confirmed active critical direct incidents trigger a hold. An unresolved report alone cannot confirm direct impact. A critical incident can remain urgent after it ages out of the numeric score. Public reads show the incident watch independently of the number.

The score API reports `result.scoreBasis`, `result.methodVersion`, `result.rankPool` and `result.rawScore`. Only `percentile` allows `result.score` to be compared with the default threshold. A missing or stale ranking produces a retryable hold. The temporary `scorePreview` field is retired. A null score means there was insufficient evidence. A legacy score remains unranked until refreshed. An incomplete refresh preserves an existing complete record.

For verification, stack audits and MCP, use `blockBreached=true` to opt into the five-year incident rule, including v9 flags. Use `blockActiveCritical=false` to opt out of the separate urgent hold. The GitHub Action equivalents are `block-breached` and `block-active-critical`. Explicit settings override the new defaults. Actions pinned to older commits retain the defaults in those commits. The independent subprocessor and uncached-domain options are unchanged. Use `fail-on-unscored: "true"` to block missing domains as well.

## Evidence updates

A new report or a change to its headline, date or source can trigger a refresh. A repeated story alone does not. Only successful fresh lookups append private observations during the original trial window. V10 scoring continues after that window closes.

## How an incident gets reviewed

Add an entry in `src/lib/incident-reviews.server.ts` after checking the public notice. Include the exact affected domain, service, occurrence date, first public day, review date, scope and public source URLs. Use the same ID for every revision of one episode. Include secondary coverage in its sources. Different episodes need different IDs and separate evidence. Use UTC calendar dates. A deployment makes the reviewed register available to cached reads. The next fresh score incorporates it into the private comparison.

Example only, using a fictional vendor.

```ts
{
  id: "cedar-2026-12-01",
  domain: "cedar.example",
  service: "Hosted application",
  sources: ["https://cedar.example/notices/2026-12-01"],
  occurredOn: "2026-12-01",
  publishedOn: "2026-12-02",
  reviewedOn: "2026-12-03",
  role: "direct",
  finding: "confirmed",
  status: "contained",
  impact: "serious",
  containedOn: "2026-12-03"
}
```

- Use `reported` or `disputed` for unresolved claims. Only a reviewed correction using `rejected` can remove an incorrectly attributed episode. Unknown scope or dates go to review.
- Confirm direct harm only from authoritative evidence of impact on that vendor. Use `supplier` for indirect incidents and `unclear` for unresolved attribution. An ongoing attack needs explicit evidence. A publication date does not establish that it is active.
- For recovery, append a new review with the same ID, new evidence, updated review day and status. Keep known milestones, including `containedOn` and `recoveredOn`. The allowed states are active, contained, resolved and unknown. Record only public information. Review source URLs must be safe to publish.
- Exact-domain verified HIBP records carry historical impact. The trial treats sensitive exposures with at least 100,000 affected accounts as critical, and other documented account or sensitive-data exposures as serious. Missing scope remains ungraded. These are provisional thresholds. A catalog entry cannot assert active status. A reviewed notice overrides a catalog estimate.

## What the trial measures

1. **Baseline** retains v9, including its automatic floor and historical decision rules. **Without floor** uses its raw security score and otherwise keeps v9 unchanged.
2. **Candidate** keeps weights 40/15/15/10/10/10. Confirmed limited, serious and critical events contribute 10, 30 and 55 Security points respectively. Each halves every 365 days from occurrence, within 1,825 days, capped at 65 total. A supplier-only event contributes no direct history. The alert is independent of that window. The trial compares the existing default gate with the v10 threshold of 60 plus an urgent hold and an incomplete-score hold.
3. **Fix evidence** requires three unique dated fixes. Explicit vendor timeline releases, published GitHub releases and dated CSAF fixes qualify. Publication dates alone, negative statements, proposed fixes, commits, pull requests and undated web claims do not establish a shipped release. A recent explicit open statement is counted for 30 days. Conflicts are unknown. The score combines verified open share and the existing median lag penalty. The trial also reports p90, sample size, unknown share and KEVs needing review. Product exploitation and federal deadlines contribute no penalty. A released fix does not establish customer deployment.
4. **Security only** tests history 30%, remediation 25%, reviewed supplier impact 15%, controls 15%, response 10% and resilience 5%. Missing components are excluded. At least 60% weighted coverage and controls are needed to display a number. This diagnostic excludes release cadence, APIs, MCP and mobile speed. A response sample needs dated containment and recovery. The response penalty uses the existing speed buckets on the median time to complete disclosure, containment and recovery. Reliability uses the current outage and status-page proxy. This diagnostic never gates users.

## Running the comparison privately

The UTC start time is the existing service-only `feed_state.last_ingest_at` value for `boomer_v10_trial`. Capture runs from that instant up to, but excluding, 30 days later. A missing clock disables capture. The final snapshot remains available after the window closes. Incident updates continue independently.

The service-only lookup JSON contains `_trial.latest`, the reviewed event ledger, the methodology annotation and compact observations from the recording window. Later writes preserve earlier observations, including entries from unverified revisions. Exact retries for the same timestamp and revision replace their matching entry. Export the original data privately before analysis. Public result adapters omit the stored comparison, trial decisions and raw revision keys. Do not serve these exports from the public directory.

Run the following read-only query in the existing private database console and export its rows as a JSON array.

```sql
select result->'_trial'->'observations' as observations
from public.lookups
where result->'_trial'->'latest'->>'methodVersion' = 'v10-incident-response'
order by domain;
```

From the checkout, use Bun to read the export offline. No credentials or network calls are needed by this script.

```sh
bun scripts/scoring-trial.ts observations.json
bun scripts/scoring-trial.ts observations.json labels.json > review.json
```

The optional labels file is an independently reviewed JSON array. Match the exact observation timestamp and domain. Include confirmed critical incidents the feed missed, with their intended observation time. Unmatched critical labels count as misses. Inspect unmatched labels for timestamp mistakes. The fields `size`, `publicAt`, `alertAt`, `recoveredAt` and `clearedAt` are optional. For example, a rejected claim could be labeled as follows.

```json
[
  {
    "domain": "cedar.example",
    "at": "2026-12-15T10:00:00Z",
    "shouldBlock": false,
    "critical": false,
    "direct": false
  }
]
```

Review all changed holds plus a random sample of unchanged decisions. Use a separate, representative sample for rate estimates. Check the number of labeled decisions alongside every proportion. Missing labels produce null rates. The report includes 95% Wilson intervals, which assume independent samples. Repeated observations for the same event are correlated. Keep one evaluation per independent case for inference and hold out the later period. The weekly top 20 uses each domain's latest score in that UTC week.

After at least 30 days, compare false blocks, critical misses, time to alert and recovery, and industry and coverage differences. Extend the evaluation if incident counts are small. The release decision does not establish improved accuracy. Review the changed holds and the missing-evidence rate before drawing conclusions.
