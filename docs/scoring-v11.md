# Boomer Index v11

This version is archived. [Version 12](scoring-v12.md) changes the weights and retains the evidence rules below.

The previous method was `v11-ai-native`. Lower raw points are better. The headline number is a percentile among complete reports on this version. To calculate percentiles, order the raw scores from lowest to highest, assign the midpoint of each exact tie and round the resulting percentiles to whole numbers.

## Shared ranks

Every company with the same displayed percentage shares one place. Each new percentage takes the next place, even if some percentages are absent. In a table starting with 0%, 0%, 0%, 1%, 3%, the ranks are #1, #1, #1, #2, #3. Raw points can order rows within a shared place. Scores, checks and history retain their original values.

The global place is `rankPool.rank`. The number of companies sharing that place is `rankPool.companiesAtRank`, including the company itself. The number of distinct percentages is `rankPool.totalRanks`. Singletons and incompatible reports have no global place.

On the leaderboard, `rank` starts at one in the selected direction after industry and review filters. The recent list and unranked reports have no list rank. A limit counts company rows and can end inside a group. The main table preserves global places across pages and name sorting. AI Labs and YC use their own sets of scored companies. Featured order and Fortune 500 numbers come from their original lists.

## What changed

Two thirds of the raw score comes from operations and one third from AI-native work. The [scorer](../src/lib/scoring.ts) uses fixed weights. Missing security evidence leaves the report incomplete. Other unobserved shares stay at 50, including the unused portion of a small fix sample. A new company earns no points for its age. The unused tool-tier placeholder is gone.

| Operating input       | Share of operations | Share of total |
| --------------------- | ------------------: | -------------: |
| Security posture      |                 40% |         26.67% |
| Email and web hygiene |                 15% |            10% |
| Remediation           |                 10% |          6.67% |
| Release cadence       |                 10% |          6.67% |
| Reliability           |                 10% |          6.67% |
| Developer readiness   |                 10% |          6.67% |
| Release trend         |                  5% |          3.33% |

The last column is rounded. For each of the five readiness checks, a verified feature adds zero, an observed absence adds its weight, and an unknown adds half. Round that checklist to whole points. Where a public Is Agentic scan exists, blend 65% checklist with 35% inverted scan and round again. Release trend compares distinct UTC days in the last 90 days (R) with the 90 days before (P). Use `50 − 40 × (R − P) / (R + P + 6)` if there are at least two days in total. A first pair of release days yields 40.

The [remediation overlay](../src/lib/remediation.ts) keeps the previous absolute small-sample caps within operations. A dated fix can receive up to 5.6/3 percentage points. Verified status alone can receive at most 5.6/6 per issue and 5.6/3 in total. When fewer than half the sample are usable, multiply the cap by twice the usable fraction. The full verified-lag and KEV rules remain in place. Public incident scoring, urgent holds, review flags, and the [private comparison](../SCORING-TRIAL.md) are independent of AI evidence.

## How the AI review works

[Battery Ventures’ 2026 report](https://www.battery.com/blog/state-of-ai-2026/) informed the product questions. [Mark Ajzenstadt’s post](https://x.com/mardehaym/status/2136356771535167664) informed the internal deployment checklist. These references motivate the questions. The index sets the rules and requires attributable evidence. Examples, investors, revenue, funding, headcount and cohort membership earn no points.

1. **Models.** The [snapshot](../src/lib/ai-native/epoch.json) covers 112 releases dated 27 December 2025 through 26 December 2026 with API, hosted or open-weight access. Use the best eligible model of an explicitly named developer. Joint developers can each qualify. Let P be 100 × (models below + half of other ties) / 111. Model credit is `max(0, 2P − 100)`. Unknown or limited access is excluded. The index uses point estimates.
2. **Products.** The [product register](../src/lib/ai-native/products.json) records decisions and sources. A lab, application or infrastructure company qualifies when AI is central to its primary business. A product alias or a business selling one AI feature does not inherit company-wide credit. Score the three dimensions below and multiply their sum by the outcome factor. Use the higher of the model and product credits once.
3. **Internal use.** The [deployment register](../src/lib/ai-native/deployments.json) cites first-party accounts of internal work. In order, the six checks cover relevant context, authorization boundaries, background work or recovery, verification, run history and a hard spending limit. Null means unverified. A customer-facing feature alone is insufficient. If the starting credit is C and k checks are documented, use `C + (100 − C) × k / 24`. This can close at most one quarter of the remaining gap.

| Product dimension | Scoring rule                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------ |
| Work              | Assistance 0, output or component 20, completed workflow or managed workload 40            |
| Technology        | Unknown 0, controlled orchestration 15, training, improvement loop or specialist engine 30 |
| Outcomes          | Unknown 0, use or test 10, vendor measurement 20, customer-published result 30             |
| Outcome factor    | Respectively 0, 0.5, 0.75 or 1                                                             |

The operating subtotal rounds once after weighting. The AI penalty is 50 minus half of the final credit. The raw score is `(2 × operating subtotal + AI penalty) / 3` to six decimal places. Calculate percentiles using these raw points, sharing the midpoint for exact ties. A company with operations of 27, product grades 2/2/2, no model and three documented practices gets 67.5 product points, 71.5625 total credit and 22.739583 raw points.

## Coverage and history

The 26 December 2026 review covers 68 product evaluations and 29 deployment accounts across 75 distinct domains. In the original pool of 586, 39 qualify for product scoring, 10 have model results and 29 have deployment evidence. These sets overlap. There are 57 domains with qualifying inputs and 55 with positive credit. For the other companies the AI component stays neutral. Public documentation favors companies that publish their work. A team example cannot establish company-wide adoption or operational safety.

The initial replay uses saved v10.10 evidence only. It retains the research date, source URLs, incident records, review controls and earlier history. The score history chart shows whole raw points. Full precision stays in the saved report and in the weights JSON for new history writes. Reports with incompatible inputs keep their earlier method. The review date belongs to the evidence snapshot. A new review requires a version change, annotation and replay.

[Epoch AI, Epoch Capabilities Index](https://epoch.ai/eci), [raw data](https://epoch.ai/data/eci_scores.csv), accessed 26 December 2026 under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We selected release dates and access categories, retained five fields, mapped developers to domains and transformed ECI values into midrank credits. No endorsement is implied.
