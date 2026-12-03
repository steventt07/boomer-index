# Boomer Index feeds and auto-score queue

- [x] Add service-role storage for live feed items, queue state, leases, and the persisted daily cap.
- [x] Implement conservative CISA ingest and optional low-cost news ingest without changing visitor search or scoring.
- [x] Implement capped queue draining through the existing lookup pipeline, scheduled jobs, and a stale on-visit hook.
- [x] Add the deduplicated “Recently breached / vulnerable” feed beside the existing board and reuse cached breakdowns.
- [x] Add focused rule tests; verify the live CISA-only flow with no key and no fake companies.
- [ ] Try a populated score-row click after a real lookup exists; blocked by zero saved scores and no research key.
