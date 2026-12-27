# Boomer Index v13

The public method is `v13-ai-evidence`. We kept the [v12 weights and calculation](scoring-v12.md#calculation) and reviewed the 529 ranked domains without qualifying AI evidence. The [27 December 2026 register](../src/lib/ai-native/coverage-2026-12-27.json) records the sources and decisions for this group. The original [model snapshot](../src/lib/ai-native/epoch.json), [product reviews](../src/lib/ai-native/products.json) and [deployment reviews](../src/lib/ai-native/deployments.json) retain their dates.

| Review outcome                            | Newly reviewed domains | All ranked domains |
| ----------------------------------------- | ---------------------: | -----------------: |
| Qualifying model, product or deployment   |                    454 |                511 |
| Positive AI credit                        |                    454 |                509 |
| Neutral because evidence was insufficient |                     75 |                 75 |
| Total reviewed                            |                    529 |                586 |

Two earlier reviews have a qualifying input worth zero credit. The 453 new internal deployment accounts and two new product assessments overlap at Crunchbase. The 529 records are domains. We kept the comparison pool fixed, including two records each for ExxonMobil, Omnicom and BreachForums. The ExxonMobil records cite the same company evidence. The Interpublic record cites work at that business before Omnicom acquired it. Both forum records remain neutral. The register links to 644 distinct URLs.

## What counts

The [evidence rules](scoring-v11.md#how-the-ai-review-works) apply to every domain. We look for a specific task in a company disclosure, interview, staff account or attributable deployment case study. This includes machine learning in operations, generative AI and agents. The cited sources identify the relevant team or business. A trial on actual company work can establish a practice at that scope. Public accounts can be incomplete or promotional and may describe past deployments. They cannot establish company-wide maturity or continued use.

- **Products** must depend on AI for the main business. We check the work completed, the technology and the strength of outcome evidence. A vendor’s measurement receives less weight than an outcome published by the customer. Results for a whole platform may reflect more than the AI contribution.
- **Internal work** can include an operation a company runs for customers. A feature offered to others, an announcement, a training session or access to a tool alone is insufficient. A product alias does not inherit another domain’s model. A named operating unit’s example counts only at the scope described.
- **Six checks** cover task context, authorization, unattended execution or recovery, verification, run history and a hard spending limit. Each practice counts at most once per domain. A missing check means unverified. A cost estimate or alert alone does not establish a spending limit.
- **Neutral reviews** keep a reason in the AI metric’s `explanation` and the date and any safe sources in `neutralAiReview`. They keep `score: null`, `noData: true` and an empty signal list. Two forum domains lacked a reliable operator account to cite. A domain outside the register has no review date. Neither situation establishes an absence of AI use.

## Reading the rescore

Take the higher of model or product credit, then add 1/24 of the remaining gap to 100 per documented practice. With no starting credit, a practice saves 1.25 raw points. AI accounts for 60% of the score and operations for 40%. Unobserved portions stay at 50. Missing security evidence leaves the report incomplete.

The initial replay covers 599 saved v12 reports. All seven operating inputs, original research dates, incident evidence and prior history stay intact. The 13 incomplete reports stay unranked. The 57 earlier qualifying reviews keep their raw scores. Only the 454 new qualifying inputs lower raw scores.

Lower percentiles are better. Exact raw ties use their midpoint. Equal rounded percentiles [share a place](scoring-v11.md#shared-ranks). The 586 comparable companies move from 43 to 79 distinct places, so rank numbers can increase even when a percentile improves. Compare percentiles when measuring relative movement. The default filtered list excludes pending reviews and calculates places again.

The [Epoch AI ECI](https://epoch.ai/eci) attribution and [snapshot selection](scoring-v11.md#coverage-and-history) remain unchanged. New evidence needs a new version, annotation and replay.
