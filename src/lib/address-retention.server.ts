import { createHmac } from "node:crypto";
import { ADDRESS_DAYS } from "./visitor-data";

type Db = typeof import("@/integrations/supabase/client.server").supabaseAdmin;
export const CLEANUP_ID = "address_cleanup";

/** Purpose separation prevents linking the two rate counters. Never log input or output. */
export function addressToken(address: string, purpose: "lookup" | "feedback") {
  const secret = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!secret) throw new Error("Address protection is unavailable.");
  const key = createHmac("sha256", secret)
    .update("boomer-index:visitor:v1:" + purpose)
    .digest();
  return (
    "v1:" +
    createHmac("sha256", key)
      .update(address.trim().toLowerCase() || "unknown")
      .digest("hex")
  );
}

// Both operations are repeatable and apply to old plain addresses as well as tokens.
// Keep the successful lease until it expires. Release after a failure for an early retry.
export async function forgetOldAddresses(db: Db, now = Date.now()) {
  const owner = crypto.randomUUID();
  const lease = { p_name: CLEANUP_ID, p_owner: owner };
  let held = false;
  try {
    const claimed = await db.rpc("acquire_job_lease", { ...lease, p_seconds: 86400 });
    if (claimed.error) throw new Error();
    if (!claimed.data) return "skipped";
    held = true;
    const before = new Date(now - ADDRESS_DAYS * 86_400_000).toISOString();
    const results = await Promise.all([
      db.from("lookup_log").delete().lt("created_at", before),
      db.from("feedback").update({ ip: null }).lt("created_at", before).not("ip", "is", null),
    ]);
    if (results.some((r) => r.error)) throw new Error();
    const time = new Date(now).toISOString();
    const marked = await db
      .from("feed_state")
      .upsert({ id: CLEANUP_ID, last_success_at: time, updated_at: time });
    if (marked.error) throw new Error();
    return "cleared";
  } catch {
    if (held) {
      try {
        await db.rpc("release_job_lease", lease);
      } catch {
        /* expires after one day */
      }
    }
    console.error("Address cleanup failed. Retry on the next scheduled run.");
    return "failed";
  }
}
