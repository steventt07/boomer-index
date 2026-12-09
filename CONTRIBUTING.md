# Contributing to the Boomer Index

Thanks for helping keep the index honest. Contributions are welcome, and this file explains how they work.

## Ground rules

- **Public signals only.** Every signal must come from a public source and carry a working `http(s)` source link. No scanning, probing, fuzzing or brute-forcing anyone's infrastructure, and no non-public or leaked data.
- **Never invent a score or a signal.** When evidence is missing the metric shows "No data". Missing data is never a penalty.
- **No naming and shaming.** Copy stays short, a bit playful, and factual. Don't make "worst offenders" lists or write insulting copy about companies.

## Methodology changes need maintainer approval

New metrics, new scored signals, weight changes, and formula changes all need the maintainer's approval **before** a PR is merged. To propose one:

1. Open an issue describing the change, with the public source(s) it relies on. Link the dataset or API, its license or terms, and how you match records to the right company without guessing.
2. Explain the expected effect, such as which companies move and roughly by how much.
3. Once approved, the PR must:
   - keep scoring pure and deterministic in `src/lib/scoring.ts`, with tests in `src/test/`,
   - bump `CURRENT_METHOD_VERSION` in `src/lib/history.ts` and add a matching `methodology_annotations` entry,
   - treat fetch failures or unmatched companies as "no data", never as a penalty.

Bug fixes, UI improvements, docs and tests don't need a prior issue. Just open a PR.

## Development

See the README's "Local development" section. Before opening a PR, run:

```sh
npm test
npm run lint
npm run build
```

Never commit secrets. Use `.env.local` for local values, and see `.env.example` for the variable names.

The database schema is managed by Lovable (`drizzle/`), so propose schema changes in an issue rather than editing migrations by hand.

## Disputing a score or adding data sources

- **Wrong score or missing public evidence:** open an issue using the **Wrong Score or Missing Evidence** template (`.github/ISSUE_TEMPLATE/wrong-score.yml`) with verifiable public URLs.
- **New vendor alias or public source:** open an issue using **Add Vendor Alias or Public Data Source** (`.github/ISSUE_TEMPLATE/add-vendor-or-source.yml`) linking official identity verification (`VENDOR_DOMAINS`, `NVD_SOURCES`, or RSS feeds).
