// Who is posting. Real sign-in everywhere, except a made-up person on a local dev server.
import { createMiddleware } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Both halves are fixed at build time, so none of the made-up sign-in survives a real build. */
export const ROASTS_DEV = import.meta.env.DEV && import.meta.env["VITE_ROASTS_DEV"] === "1";
export const DEV_USER_ID = "00000000-0000-4000-8000-000000000001";

const devAuth = createMiddleware({ type: "function" }).server(({ next }) =>
  next({ context: { userId: DEV_USER_ID } }),
);

/** Gives handlers `context.userId`. */
export const requireRoaster = (ROASTS_DEV ? devAuth : requireSupabaseAuth) as typeof devAuth;
