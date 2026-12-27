# Analyze Boomer Index data

Use the [query builder](https://boomerindex.com/docs#analysis) to preview a filter, then open the JSON or [download a CSV](https://boomerindex.com/api/public/v1/leaderboard?view=analysis&format=csv). All the requests below read saved data. They need no credentials and use zero paid research credits.

## Pick an interface

| Task                                               | REST                                                                                                                                                 | Read-only MCP          |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Compare companies or get group statistics          | [Ranked data](https://boomerindex.com/api/public/v1/leaderboard?view=analysis&domains=openai.com,anthropic.com,deepmind.google,mistral.ai,cisco.com) | `analyze_companies`    |
| Read evidence for one company                      | [Scorecard](https://boomerindex.com/api/public/v1/score?domain=openai.com)                                                                           | `lookup_company_score` |
| Trace a company's score across methodology changes | [History](https://boomerindex.com/api/public/v1/score?view=history&domain=mistral.ai)                                                                | `get_company_history`  |
| Load a spreadsheet                                 | [CSV](https://boomerindex.com/api/public/v1/leaderboard?view=analysis&format=csv)                                                                    | Use the HTTP download  |

The existing leaderboard without `view=analysis` still ranks the selected list in the requested direction. Its default `least` list omits companies awaiting incident review. The analysis view includes every complete, ranked report on the current method by default. All its ranks and tie counts are global. Incomplete reports and reports on earlier methods remain available by domain.

## Download the data

```sh
curl -fsS 'https://boomerindex.com/api/public/v1/leaderboard?view=analysis&format=csv' -o ranking.csv
curl -fsS 'https://boomerindex.com/api/public/v1/leaderboard?view=analysis&cohort=AI%20Labs&sort=aiCredit&limit=5'
curl -fsS 'https://boomerindex.com/api/public/v1/score?view=history&domain=mistral.ai&limit=30'
```

| Parameter  | Values and defaults                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domains`  | Up to 25 canonical domains. Use a comma-separated list for REST and an array for MCP. A requested domain excluded by another filter also appears in `unmatchedDomains`.         |
| `cohort`   | `AI Labs`, `Fortune 500` or `YC`. Omit for all. A company can belong to several groups.                                                                                         |
| `industry` | Use a saved category from [OpenAPI](https://boomerindex.com/openapi.json), such as `Tech/Software` or `Finance`. Use `Uncategorized` for missing assignments. Default is `all`. |
| `review`   | `all` (default), `clear`, `pending` or `unknown`. This tracks incident review availability. A clear review does not certify a company as safe.                                  |
| `sort`     | `rank` (default), `domain` or `aiCredit` (highest first, nulls last).                                                                                                           |
| `limit`    | JSON defaults to 50 and allows 100. CSV defaults to 10,000 and allows 10,000. MCP defaults to 10 and allows 25.                                                                 |
| `offset`   | Start at zero, then use `nextOffset` until null. Pages can split a tie.                                                                                                         |
| `snapshot` | Return the token from the first page on subsequent requests and keep the filters and sort unchanged.                                                                            |
| `format`   | REST analysis supports `json` (default) and `csv`.                                                                                                                              |

The CSV includes the snapshot and scoring version in each row. Multiple sources or group names share a cell separated by `|`. A blank cell represents a missing value. Text that spreadsheet software could interpret as a formula starts with an apostrophe. Use JSON for exact text. The response headers `X-Boomer-Snapshot`, `X-Total-Count` and, when needed, `X-Next-Offset` support CSV pagination.

## Read a consistent snapshot with Python

The snapshot identifies the current export content. It checks consistency between pages. Save the rows and token together to reproduce an analysis later. The `asOf` field records when the server last built the ranking or verified its inputs. It can advance while the content token stays the same. Individual evidence dates are in `researchedAt`, `rescoredAt` and `ai.reviewedOn`.

The API and MCP share a ranking for up to 30 seconds. While requests are coming in, the server starts checking for changes before that deadline. It compares the complete set of report revisions, incident evidence and UTC day. An expired ranking is eligible for reuse only after a successful comparison. A failed source check cannot renew a previous review clearance.

JSON responses can include `Server-Timing` entries for each read. Durations are in milliseconds and may overlap.

| Description      | What happened                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `local`          | This worker already held a fresh result.                                                                                          |
| `shared`         | This request joined another request already in progress on this worker.                                                           |
| `regional`       | The hosting region returned a fresh value from the named cache.                                                                   |
| `verified`       | The worker used a cross-worker copy checked against live source versions. A scorecard and its suppliers can share one such check. |
| `checked`        | The server compared an earlier ranking with fresh inputs or derived the rank pool from a verified ranking.                        |
| `cold`, `direct` | The server used the original database readers after a miss or without a regional cache.                                           |

The optional `edge` entry reports the last sample of whether the host retained a write on this worker. Only `regional` on the read itself counts as a regional hit. If a host operation fails, `edgeop` names the operation (`open`, `read`, `write` or `check`) and a fixed error category. No URLs or exception messages appear in these labels. A worker skips this optional cache for one minute after an error or a missing readback. Local reads and database verification continue during that interval.

The authenticated maintenance job prepares public ranking rows, leaderboard orders, company reports with suppliers and history with method notes. A worker checks the application build, UTC day, source versions and checksum before using a stored block. Copies keep the time of their original check. Queries for aliases still resolve the saved owner. An absent, corrupt or outdated block falls back to the existing database readers. No public read writes a block, starts maintenance or spends research credits. Each MCP response retains the caller’s own request ID.

```python
import json
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

base = "https://boomerindex.com/api/public/v1/leaderboard"

def ranking():
    for attempt in range(3):
        params = {"view": "analysis", "limit": 100}
        rows = []
        while True:
            try:
                with urlopen(base + "?" + urlencode(params), timeout=30) as response:
                    page = json.load(response)
            except HTTPError as error:
                if error.code == 409:
                    break  # Discard any rows already collected and restart.
                raise
            rows.extend(page["companies"])
            if page["nextOffset"] is None:
                assert len(rows) == page["total"] == len({r["domain"] for r in rows})
                return page["snapshot"], rows
            params.update(snapshot=page["snapshot"], offset=page["nextOffset"])
    raise RuntimeError("The ranking kept changing. Please retry later.")

snapshot, companies = ranking()
print(snapshot, len(companies))
for company in companies[:5]:
    print(company["rank"], company["name"], company["score"], company["ai"]["credit"])
```

A `400` indicates an invalid parameter. A `404` on a domain read means the saved report is missing. A `409 snapshot_changed` means the export changed during pagination. Discard that partial result and restart. On `503`, back off before retrying. Use the CSV or paginated API for bulk analysis to avoid issuing a separate scorecard request for every company.

## Interpret scores and evidence

- Lower `score` percentiles and lower weighted `rawScore` values are better. Companies with the same displayed percentile share `rank`. `companiesAtRank` counts all companies in that place. Raw values and domain names provide deterministic ordering within it.
- Higher `ai.credit` is better. A documented zero is numeric. A neutral or unreviewed record has null credit. `ai.status`, `ai.reviewedOn` and `ai.sources` explain the distinction. A neutral review can include sources.
- `baseWeights` gives the method weights. Each entry in `metrics` gives a component score, its saved effective weight and evidence state. Missing observations stay null in the export. See the [methodology](https://boomerindex.com/docs#v13) for neutral defaults and rounding.
- `summary` covers every match before pagination. Metric means exclude missing and fully assumed values. The qualifying credit mean includes documented zeroes. Each mean has a sample count. Filters can change results without changing global ranks.

## Inspect history in JavaScript

History uses UTC dates, oldest first within the requested window. Each point carries its own method version. Keep null scores as gaps, and examine `restated` and the accompanying method notes before interpreting a jump as a change in the company. Raw historical points can be rounded. The latest point may reflect the current saved score. History defaults to the last 90 observations and accepts up to 365. `before` is exclusive.

```js
const url = new URL("https://boomerindex.com/api/public/v1/score");
url.search = new URLSearchParams({
  domain: "mistral.ai",
  view: "history",
  limit: "30",
}).toString();

const response = await fetch(url);
if (!response.ok) throw new Error("History request failed with HTTP " + response.status);
const history = await response.json();
console.table(history.points);
if (history.nextBefore) {
  url.searchParams.set("before", history.nextBefore);
  console.log("Older scores", url.href);
}
```

## Connect an MCP client

Use the remote Streamable HTTP URL `https://boomerindex.com/api/public/mcp?mode=analysis`. Clients with an `mcpServers` configuration can use the following entry. Leave the authorization header empty.

```json
{
  "mcpServers": {
    "boomer-index": {
      "type": "http",
      "url": "https://boomerindex.com/api/public/mcp?mode=analysis"
    }
  }
}
```

Ask the client to compare OpenAI, Anthropic, Google DeepMind, Mistral AI and Cisco by global rank and AI credit. A tool call can use this argument object.

```json
{
  "domains": ["openai.com", "anthropic.com", "deepmind.google", "mistral.ai", "cisco.com"],
  "sort": "rank"
}
```

The endpoint allows only the three tools in the table above. Read `result.structuredContent` or parse the JSON in `result.content[0].text`. Check both JSON-RPC errors and `result.isError` before using data. Bound request bodies to 64 KiB. The full endpoint at `/api/public/mcp` also offers other tools, including the authorized community posting tool.

## Run the regression test locally

```sh
npm ci
npm run build
npm run test:worker
npm run test:load
```

The load test sends 18,432 calls directly to a compiled worker with 600 synthetic companies and a 5 ms delay per database read. It checks cold and repeated requests, cross-company isolation, REST and MCP parity, read counts and zero external calls or writes. The test has no remote target option. Throughput depends on the test machine. A deployed service also depends on network, database and hosting limits.
