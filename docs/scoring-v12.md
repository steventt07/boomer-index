# Boomer Index v12

This version is archived. [Version 13](scoring-v13.md) expands the AI evidence review and retains the weights below.

The previous method was `v12-ai-first`. Documented AI-native work counts for 60% and operations for 40%. [Version 11](scoring-v11.md) gave AI-native work one third of the weight. Only the blend changed. Both versions use the same evidence, eligibility rules and individual metrics.

AI tools can help teams ship and respond to problems. We count documented AI work once. Faster releases, better uptime and faster fixes must still show up in the operating evidence.

## Calculation

| Input                 | Share of operations | Share of raw score |
| --------------------- | ------------------: | -----------------: |
| AI-native work        |                   — |                60% |
| Security posture      |                 40% |                16% |
| Email and web hygiene |                 15% |                 6% |
| Remediation           |                 10% |                 4% |
| Release cadence       |                 10% |                 4% |
| Reliability           |                 10% |                 4% |
| Developer readiness   |                 10% |                 4% |
| Release trend         |                  5% |                 2% |

1. Calculate the [operating subtotal](../src/lib/scoring.ts) using the seven operating weights. Keep unobserved portions at 50, including unused weight for small remediation samples. Missing security evidence leaves the report incomplete. Round the subtotal once to whole points.
2. Use the larger of the model and discounted product credits. Each of six documented internal practices closes 1/24 of the remaining gap to 100. The [AI evidence rules, sources and attribution](scoring-v11.md#how-the-ai-review-works) are unchanged. The AI penalty is `50 − credit / 2`. Without qualifying evidence it stays at 50.
3. Calculate `0.40 × operating subtotal + 0.60 × AI penalty`. Keep six decimal places. Lower raw points are better. An extra 10 points of AI credit reduces the raw score by 3 points, up to a total reduction of 30. The operating subtotal can contribute up to 40 points.

For example, an operating subtotal of 27 and AI credit of 71.5625 give an AI penalty of 14.21875. The two contributions are 10.8 and 8.53125, for a raw score of 19.33125. Without AI evidence, the same operating inputs produce 40.8 raw points.

## Reading the ranking

The headline percentage compares complete v12 reports. For two or more eligible companies, sort by raw score, average the zero-based positions of exact ties, divide by the number of peers excluding the company and round the percentage to a whole number. Equal percentages share one place. For example, 0%, 0%, 0% and 1% receive #1, #1, #1 and #2. [Shared ranks and filters](scoring-v11.md#shared-ranks) apply as before.

On the initial 26 December 2026 replay, 57 of the 586 ranked companies had qualifying AI evidence and 55 earned positive credit. Public evidence can favor teams that document their work. Companies with no qualifying evidence retain their order relative to each other. Their percentage can still move when other companies change position.

The replay uses saved v11 inputs. It preserves research dates, source links, reviews, history and older reports. Scores based on other methodologies remain outside this pool. Incident holds, incomplete reports and default verification rules still apply independently of AI credit.
