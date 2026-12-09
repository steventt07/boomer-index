## Summary

Describe the change and why it improves Boomer Index accuracy, transparency, or UX.

## Methodology & Public-Data Checklist

- [ ] No paid API credits (`runLookup`, `context.dev`, Lovable AI Gateway) triggered from unauthenticated public routes or client renders
- [ ] All new security/reliability/agentic/hygiene claims require verifiable public URLs
- [ ] If scoring weights, formulas, or penalties changed: bumped `CURRENT_METHOD_VERSION` and updated `CURRENT_METHOD_ANNOTATION` in `src/lib/history.ts`
- [ ] Did not edit Lovable-managed files (`supabase/migrations/`, `drizzle/`, `src/integrations/supabase/types.ts`)
- [ ] Added or updated unit tests in `src/test/`
- [ ] Verified locally:
  - `npx tsc --noEmit`
  - `bun run test`
  - `bun run lint`
  - `bun run build`
