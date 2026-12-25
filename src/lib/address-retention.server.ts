import { ADDRESS_DAYS } from "./legal";

/**
 * Forgets the internet addresses we saved more than ADDRESS_DAYS ago, as /privacy promises.
 * A lookup_log row is nothing but an address and a time, so it goes. Feedback stays without its
 * address. Never throws, so the job that calls it carries on, and the next run tries again.
 */
export async function forgetOldAddresses(now = Date.now()): Promise<void> {
  const before = new Date(now - ADDRESS_DAYS * 86_400_000).toISOString();
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const results = await Promise.all([
      supabaseAdmin.from("lookup_log").delete().lt("created_at", before),
      supabaseAdmin
        .from("feedback")
        .update({ ip: null })
        .lt("created_at", before)
        .not("ip", "is", null),
    ]);
    if (results.some(({ error }) => error)) throw new Error("not cleared");
  } catch {
    console.error("Clearing old internet addresses failed; the next run tries again.");
  }
}
