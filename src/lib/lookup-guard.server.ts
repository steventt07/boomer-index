import { addressToken } from "./address-retention.server";
import { createHash } from "node:crypto";
import type { LookupResponse } from "./boomer.server";

type Db = typeof import("@/integrations/supabase/client.server").supabaseAdmin;
type Failure = Extract<LookupResponse, { ok: false }>;

export const accountingUnavailable: Failure = {
  ok: false,
  code: "storage_unavailable",
  message: "We couldn't verify the saved data or research budget. Please try again shortly.",
};
export const researchBusy: Failure = {
  ok: false,
  code: "lookup_busy",
  message: "A check is already in progress. Try the saved report in a moment.",
};

async function lease(db: Db, name: string, seconds: number) {
  const owner = crypto.randomUUID();
  const { data, error } = await db.rpc("acquire_job_lease", {
    p_name: name,
    p_owner: owner,
    p_seconds: seconds,
  });
  if (error) throw new Error("Research lease unavailable");
  if (!data) return null;
  return async () => {
    try {
      const result = await db.rpc("release_job_lease", { p_name: name, p_owner: owner });
      if (result.error) throw new Error();
    } catch {
      // The lease expires on its own. A release failure cannot undo a saved score.
      console.error("Could not release a research lease.");
    }
  };
}

// A fixed number of slots bounds job_leases even when arbitrary names are entered.
// All workers, including cron, take the same slot for the resolved domain.
export function researchSlot(input: string) {
  return "lookup-" + createHash("sha256").update(input).digest("hex").slice(0, 4);
}
export const claimResearch = (db: Db, slot: string) => lease(db, slot, 300);

export async function reserveVisitor(db: Db, address: string): Promise<Failure | null> {
  const ip = addressToken(address, "lookup");
  // Serialize the short count + insert only, never the provider calls. Every
  // visitor competes for the same global 24-hour limit across all workers.
  const started = Date.now();
  const release = await lease(db, "visitor-reservation", 30);
  if (!release) return researchBusy;
  try {
    const [hour, day] = await Promise.all([
      db
        .from("lookup_log")
        .select("id", { count: "exact", head: true })
        .eq("ip", ip)
        .gte("created_at", new Date(started - 3_600_000).toISOString()),
      db
        .from("lookup_log")
        .select("id", { count: "exact", head: true })
        .gte("created_at", new Date(started - 86_400_000).toISOString()),
    ]);
    if (
      hour.error ||
      day.error ||
      hour.count == null ||
      day.count == null ||
      Date.now() - started > 10_000
    )
      return accountingUnavailable;
    if (hour.count >= 5)
      return {
        ok: false,
        code: "rate_limited",
        message: "Five fresh lookups per hour. Saved reports still load instantly.",
      };
    if (day.count >= 200)
      return {
        ok: false,
        code: "rate_limited",
        message:
          "We've hit today's research budget. Try again tomorrow. Saved reports are still available.",
      };
    const saved = await db.from("lookup_log").insert({ ip });
    if (saved.error || Date.now() - started > 25_000) return accountingUnavailable;
    return null;
  } finally {
    await release();
  }
}
