# Server evidence and history rules

- CSAF parsing stays pure in `src/lib/csaf.ts`; its scoring hook reuses the three-dated-fix threshold; why: vendor advisory evidence must not add I/O or change formulas.
- CSAF reads live in `csaf.server.ts`, cached and capped; merge after parallel official reads, preserving existing dated fixes; why: failures stay neutral and no paid research is added.
- History uses pure `history.ts`, service-only `history.server.ts`, and public read-only `history.functions.ts`; fresh saves use request `waitUntil`, daily snapshots use a database lease plus `feed_state` and conflict-ignore inserts; why: no paid research, blocked lookup responses, overwritten scored rows, or duplicate daily runs.