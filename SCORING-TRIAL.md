# Boomer Index scoring trial

The main score, rankings, history, badges and default GitHub Action keep v9. During the 30-day window, each successful fresh lookup computes a v10 preview using the same evidence and clock. Reading an older score does not invent a v10 history. There is no automatic promotion after 30 days.

## What users see

Company reports show the v10 preview beside v9. The score API exposes only the method identifier and score under `result.scorePreview` when the domain, timestamp, baseline method and baseline score match. A null score means there is insufficient evidence. A missing preview means no matching observation is available. The preview cannot change the default decision. A refresh after the trial window removes an outdated preview while retaining private observations for evaluation.

The company report and score API include an incident watch above the index. The watch can say urgent, review, none or unknown. An unverified story, denial, SEC filing of unclear scope or supplier incident alone cannot establish direct impact. Confirmed active critical incidents remain urgent until a reviewed update changes the finding. Data more than seven days old gets a reminder to verify the status. No open alert means no open alert in the checked records.

New stories and changes to a source's title, publication date or origin can trigger a refresh even on the same day. A repeated story doesn't requeue merely because the last score was below 81. Cached reads combine feed evidence with the stored review. On-visit free feed maintenance becomes eligible after an hour. Actual refresh time depends on traffic and the configured server jobs. Existing paid caps remain in force.

The optional `blockActiveCritical=true` flag works with verify, stack audit and MCP. The GitHub Action accepts `block-active-critical: "true"` and checks that the API acknowledged the policy. Deploy the API first. A confirmed direct incident marked active and critical fails that check even at a score of zero. The existing five-year `blockBreached`, numeric maximum, subprocessor and incomplete-data controls stay independent. The active rule alone does not block unknown coverage. Set the existing incomplete and unscored policies according to the required level of coverage.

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
2. **Candidate** keeps weights 40/15/15/10/10/10. Confirmed limited, serious and critical events contribute 10, 30 and 55 Security points respectively. Each halves every 365 days from occurrence, within 1,825 days, capped at 65 total. A supplier-only event contributes no direct history. The alert is independent of that window. The trial compares the existing default gate with a proposed threshold of 60 plus an urgent hold and an incomplete-score hold.
3. **Fix evidence** requires three unique dated fixes. Explicit vendor timeline releases, published GitHub releases and dated CSAF fixes qualify. Publication dates alone, negative statements, proposed fixes, commits, pull requests and undated web claims do not establish a shipped release. A recent explicit open statement is counted for 30 days. Conflicts are unknown. The score combines verified open share and the existing median lag penalty. The trial also reports p90, sample size, unknown share and KEVs needing review. Product exploitation and federal deadlines contribute no penalty. A released fix does not establish customer deployment.
4. **Security only** tests history 30%, remediation 25%, reviewed supplier impact 15%, controls 15%, response 10% and resilience 5%. Missing components are excluded. At least 60% weighted coverage and controls are needed to display a number. This diagnostic excludes release cadence, APIs, MCP and mobile speed. A response sample needs dated containment and recovery. The response penalty uses the existing speed buckets on the median time to complete disclosure, containment and recovery. Reliability uses the current outage and status-page proxy. This diagnostic never gates users.

## Running the comparison privately

The UTC start time is the existing service-only `feed_state.last_ingest_at` value for `boomer_v10_trial`. Capture runs from that instant up to, but excluding, 30 days later. A missing clock disables capture. The final snapshot remains available after the window closes. Incident updates continue independently.

The service-only lookup JSON contains `_trial.latest`, the reviewed event ledger, the methodology annotation and up to 96 compact observations from the last 31 days per domain. Retention is applied on fresh writes. Capture a private export before data ages out. Public result adapters omit the stored comparison, trial decisions and raw revision keys. Do not serve these exports from the public directory.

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
[{"domain":"cedar.example","at":"2026-12-15T10:00:00Z","shouldBlock":false,"critical":false,"direct":false}]
```

Review all changed holds plus a random sample of unchanged decisions. Use a separate, representative sample for rate estimates. Check the number of labeled decisions alongside every proportion. Missing labels produce null rates. The report includes 95% Wilson intervals, which assume independent samples. Repeated observations for the same event are correlated. Keep one evaluation per independent case for inference and hold out the later period. The weekly top 20 uses each domain's latest score in that UTC week.

After at least 30 days, compare false blocks, critical misses, time to alert and recovery, and industry and coverage differences. Extend the evaluation if incident counts are small. Keep v9 until the reviewed holdout supports the change. A public switch requires a separate release with an explicit methodology version, public annotation, restatement handling and a migration for existing CI policies. No changes to Lovable-managed database files are needed for this private trial.
