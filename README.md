# Boomer Index

Build "Boomer Index" — a one-page app. Anyone types a company (name or domain) and gets an honest, sourced 0–100 score of how "cooked" its software stack is, based on PUBLIC signals only. Framing: we're in an era of mass company breaches. Copy: short, a bit playful, factual. Never name-and-shame (no "worst offenders" lists, no insulting copy about companies). Footer disclaimer: "Public signals only. Not a security audit. We never scan or probe anyone's infrastructure."

## UI (single page)
- Hero: title "Boomer Index", subtitle like "How cooked is their stack? Public signals, real sources."
- Search box (company name or domain, e.g. "okta.com" or "Okta") + button. Loading state that says research takes ~20–40s.
- Result: company logo + name + domain, then a BIG score 0–100 with a clear direction label right under it: "0 = fresh · 100 = fully cooked" (higher = more cooked). Color scale green→red. Short playful verdict band by range (0–20 "Fresh", 21–40 "Lightly toasted", 41–60 "Medium", 61–80 "Well done", 81–100 "Fully cooked").
- If the result is marked incomplete (security data missing), show "Incomplete — not enough public security data to score" instead of a big number, and still show any other metrics.
- Breakdown: one card per metric with: name, weight actually used (e.g. 60%, or reweighted e.g. 13.3%), metric score 0–100 or a "No data" badge, a short explanation, and the list of signals behind it — each signal is a line of text + a source link (domain shown, opens in new tab). Never show a signal without a source link.
- If any non-security metric has no data, show a note: "No public data for X, Y — their 10% weights were redistributed across the other available non-security metrics. Security stays at 60%."
- "How we score" collapsible section explaining the fixed weights and rules below.
- Show "Last researched <date>" and "cached" if served from cache.

## FIXED WEIGHTS (never change)
Security posture 60%, Agentic readiness 10%, Time to deployment 10%, Vulnerabilities fixed 10%, Reliability 10%.
Reweighting rule: if a non-security metric has no data, drop it and split the 40% evenly-proportionally among the remaining available NON-security metrics (security stays exactly 60%). If ALL non-security metrics are missing, the score is just the security score (still label which metrics were missing). If security has no data → overall score is "incomplete" (null) — do not compute a number.

## Backend (Lovable Cloud edge function `boomer-score`) — the API key must never be in client code
- Reads secret `CONTEXT_DEV_API_KEY` via Deno.env. If missing, return HTTP 503 {error:"missing_api_key"} and the UI shows "Backend not configured yet." Do NOT hardcode any key and do NOT call context.dev from the browser.
- context.dev REST API: base `https://api.context.dev/v1`, header `Authorization: Bearer ${CONTEXT_DEV_API_KEY}`, JSON POST bodies.
  1. Resolve company: `POST /brand/retrieve` with `{"type":"by_domain","domain":"okta.com","maxSpeed":true}` if input contains a dot, else `{"type":"by_name","name":"Okta","maxSpeed":true}` (name 3–30 chars). Response: `brand.domain`, `brand.title`, `brand.logos[]` (use first `type:"icon"` or `"logo"` url), `brand.stock`, `brand.industries`. If not found, return a friendly "Couldn't find that company" error.
  2. Research: `POST /web/answers` with `{"mode":"fast","timeoutOpts":{"milliseconds":60000,"behavior":"return-partial"},"task": <task>,"json_format": <format>}`. Response has `json_content` (the object) and `sources` (array of URLs).
     task = "Using only public sources about the company {title} ({domain}), report factual public signals. Only include items about products/services made by THIS company; exclude similarly named companies. (1) publicly disclosed security breaches/incidents in the last 5 years with dates; (2) whether it has a vulnerability disclosure or bug bounty program, a trust/security page, and certifications like SOC 2 / ISO 27001; (3) public CVEs in its own products from the last 3 years and whether they were patched, with days to fix if known; (4) whether it has a public status page and notable outages in the last 2 years; (5) public engineering release cadence (changelog/release notes frequency); (6) agentic readiness: public API, OpenAPI docs, MCP server. Use null when unknown. Every signal must cite a source URL."
     json_format = {"breaches":[{"date":"","summary":"","source":""}],"security_program":{"bug_bounty_or_vdp":true,"trust_page_url":"","certifications":[""],"sources":[""]},"vulnerabilities":[{"id":"","summary":"","patched":true,"days_to_fix":0,"source":""}],"reliability":{"status_page_url":"","notable_outages":[{"date":"","summary":"","source":""}]},"deployment":{"changelog_url":"","release_cadence":"","source":""},"agentic":{"public_api":true,"openapi_docs":true,"mcp_server":true,"notes":"","sources":[""]}}
  3. Breach news: `POST /news/search` with `{"searchBy":{"type":"natural_language","query":"{title} data breach security incident"},"filterBy":{"date":{"from":<epoch ms 5 years ago>,"to":<now ms>}},"limit":10}`. Response `data[]` with `title`, `url`, `published_at`, `source.domain`. Keep only articles whose title contains the company name (case-insensitive) AND a breach word (breach, hack, hacked, leak, ransomware, compromise, stolen, exposed, cyberattack). Use them as extra security signals (dedupe by URL; group near-identical titles).
- Run steps 2 and 3 in parallel. Total timeout ~90s.

## Deterministic scoring (in the edge function; never invent signals — drop any signal without an http(s) source URL)
Security posture (0–100, higher = more cooked):
  - Has data if: ≥1 sourced breach OR ≥1 relevant breach news article OR any non-null security_program field with a source.
  - base 40; +15 per distinct disclosed breach in last 5 years (count = max(sourced web-answers breaches, distinct breach-news stories), cap +45); +5 if any breach in the last 24 months; −10 if bug bounty/VDP = true; −10 if trust_page_url present; −10 if certifications include SOC 2 or ISO 27001. Clamp 0–100.
Vulnerabilities fixed: only CVEs whose year (from the CVE id or date) is within the last 3 years and have a source. If none, or all have patched=null → No data. Otherwise score = 100 × (#patched=false / #with known patched status); +20 if average known days_to_fix > 90. Clamp. Signals: each CVE id + patched status.
Reliability: if no status page and no sourced outages → No data. base 30; +15 per sourced notable outage in last 2 years (cap +60); −15 if public status page URL. Clamp.
Time to deployment: if release_cadence is null → No data (a changelog URL alone can be shown as a signal but don't score). Map cadence text: daily/continuous/multiple per week → 10; weekly → 20; biweekly → 30; monthly → 40; quarterly → 65; annual/rare → 85; anything else → No data.
Agentic readiness: if public_api, openapi_docs and mcp_server are all null → No data. Otherwise score = 100 − 35·(public_api===true) − 25·(openapi_docs===true) − 40·(mcp_server===true). Signals list what was found and what wasn't found publicly.
Overall = 0.6·security + Σ(reweighted non-security). Round to integer.

Return JSON: {company:{name,domain,logo}, score|null, incomplete:boolean, metrics:[{key,name,baseWeight,usedWeight,score|null,noData:boolean,explanation,signals:[{text,sourceUrl}]}], missingMetrics:[...], researchedAt, cached}.

## Cost protection (important — each lookup costs paid API credits)
- Enable Lovable Cloud DB. Table `lookups` (domain primary key, result jsonb, created_at). Before calling context.dev, normalize input → if a cached result for that domain (or exact input) is <7 days old return it with cached:true. Also cache the name→domain resolution.
- Rate limit: max 5 fresh (non-cached) lookups per IP per hour and 200 fresh lookups per day globally (table `lookup_log`); over the limit return 429 with a friendly message.
- RLS on: only the edge function (service role) reads/writes these tables.

No mock data anywhere — if the backend fails, show the error, never fake numbers. No auth, no payments.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://boomer-index.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/4741d1fa-1e8a-4069-af93-3e85ee1559ef).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
