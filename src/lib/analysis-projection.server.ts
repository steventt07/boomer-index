import { CURRENT_METHOD_VERSION } from "./history";
import type { AnalysisRow, AnalysisSnapshot } from "./public-analysis";
import { WEIGHTS } from "./scoring";

export type VerifiedSnapshot = AnalysisSnapshot & { revision: string | null };

// This is a private text column. Never change HTTP encodings here. Keep
// older JSON readable during a rollout and cap both stored and decoded data.
const MAX_BYTES = 4 * 1024 * 1024;
const PREFIX = "gz1:";
export async function encodeProjection(
  json: string,
  threshold = 32 * 1024,
): Promise<string | null> {
  const raw = new TextEncoder().encode(json);
  if (raw.length > MAX_BYTES) return null;
  if (raw.length < threshold || typeof CompressionStream === "undefined") return json;
  const stream = new Response(raw).body!.pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  if (PREFIX.length + Math.ceil(bytes.length / 3) * 4 >= raw.length) return json;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return PREFIX + btoa(binary);
}

export async function decodeProjection(payload: string) {
  if (payload.length > MAX_BYTES) throw new Error("Saved ranking too large.");
  if (!payload.startsWith(PREFIX)) {
    if (new TextEncoder().encode(payload).length > MAX_BYTES)
      throw new Error("Saved ranking too large.");
    return payload;
  }
  const bytes = Uint8Array.from(atob(payload.slice(PREFIX.length)), (c) => c.charCodeAt(0));
  const reader = new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip")).getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let json = "";
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return json + decoder.decode();
      size += value.length;
      if (size > MAX_BYTES) throw new Error("Decoded ranking too large.");
      json += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Only public, ordered rows define the external pagination token. Neither the
// private input revision nor a verification timestamp belongs in it.
export async function analysisDigest(rows: readonly AnalysisRow[]) {
  const data = new TextEncoder().encode(JSON.stringify([CURRENT_METHOD_VERSION, WEIGHTS, rows]));
  return digestBytes(data);
}

export async function digestBytes(data: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (x) => x.toString(16).padStart(2, "0")).join("");
}

// This is only a candidate. The caller must match a fresh, non-null revision
// before it can use the rows. A malformed or partial copy is just a miss.
export async function readProjection(): Promise<VerifiedSnapshot | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("analysis_snapshot_cache")
    .select("revision,payload,refreshed_at")
    .eq("id", "current")
    .abortSignal(AbortSignal.timeout(2000))
    .maybeSingle();
  if (error) throw new Error("Saved ranking unavailable.");
  return data ? parseProjection(data) : null;
}

export async function parseProjection(data: {
  revision: string;
  payload: string;
  refreshed_at: string;
}): Promise<VerifiedSnapshot | null> {
  if (!/^[0-9a-f]{64}$/.test(data.revision)) return null;
  try {
    return validateProjection(
      JSON.parse(await decodeProjection(data.payload)),
      data.refreshed_at,
      data.revision,
    );
  } catch {
    return null;
  }
}

export async function validateProjection(
  input: Partial<VerifiedSnapshot>,
  asOf: string,
  expected?: string,
): Promise<VerifiedSnapshot | null> {
  try {
    const { rows, snapshot, revision } = input;
    if (
      !revision ||
      !/^[0-9a-f]{64}$/.test(revision) ||
      (expected !== undefined && revision !== expected) ||
      !Array.isArray(rows) ||
      !rows.length ||
      rows.some(
        (r) =>
          !Number.isSafeInteger(r.rank) ||
          r.rank < 1 ||
          r.rank > rows.length ||
          (r.review !== "clear" && r.review !== "pending"),
      ) ||
      snapshot !== (await analysisDigest(rows))
    )
      return null;
    const totalRanks = rows.reduce((max, row) => Math.max(max, row.rank), 0);
    return { revision, rows, snapshot, totalRanks, asOf };
  } catch {
    return null;
  }
}
