import { contextRequest } from "./boomer.server";
import { canStartPaidBatch } from "./provider-pause.server";
// Server-only Context.dev page monitor sync (cron drain) and signed webhook receiver.
// Never exposes or logs CONTEXT_DEV_API_KEY, webhook.secret, full signatures, or full payloads.
import { upsertScoreQueueWithPriorityFallback } from "./backfill.server";
import { stopAutoScoreForDay, withLease } from "./feeds.server";
import {
  CONTEXT_MONITOR_WEBHOOK_URL,
  MONITOR_COMPANY_CAP,
  MONITOR_SHARED_TAG,
  MONITOR_SYNC_MAX_CREATES,
  MONITOR_SYNC_MAX_DELETES,
  MONITOR_SYNC_MAX_UPDATES,
  RECENT_USER_LOOKUP_DAYS,
  buildCreateMonitorPayload,
  extractCompanyMonitorTargets,
  extractMonitorDomainFromTags,
  extractMonitorIdFromWebhook,
  hasBoomerMonitorTag,
  isSignatureTimestampWithinTolerance,
  parseContextSignatureHeader,
  planMonitorReconciliation,
  selectEligibleCompanies,
  shouldDebounceMonitorRescore,
  verifyContextWebhookSignature,
  type DesiredPageMonitor,
  type RemoteMonitorRecord,
} from "./monitors";
import type { BoomerResult } from "./scoring";
import { KeyedTtlCache } from "./server-cache";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

const CONTEXT_API = "https://api.context.dev/v1";
const MONITOR_API_TIMEOUT_MS = 15_000;
const MAX_LIST_PAGES = 20;
const MAX_WEBHOOK_BYTES = 1_048_576;
const MAX_SEEN_EVENT_IDS = 2000;
const SEEN_EVENT_TTL_MS = 7 * 86_400_000;
const DAY_MS = 86_400_000;

export type MonitorAuthRecord = {
  id: string;
  name: string;
  tags: string[];
  webhookSecret: string | null;
  missingSecret: boolean;
};

export type MonitorSyncSummary = {
  ok: boolean;
  reason:
    | "disabled"
    | "missing_api_key"
    | "lease_busy"
    | "provider_pause"
    | "provider_quota"
    | "list_failed"
    | "db_error"
    | "synced";
  eligibleCompanies: number;
  desiredMonitors: number;
  existingBoomerMonitors: number;
  ignoredNonBoomer: number;
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  errors: number;
};

const monitorAuthCache = new KeyedTtlCache<MonitorAuthRecord | null>({
  scope: "monitors",
  ttlMs: 5 * 60_000,
  staleTtlMs: 5 * 60_000,
  maxEntries: 512,
});

const seenEventIds = new Map<string, number>();
let loggedMissingWebhookSecret = false;

export function clearMonitorCachesForTest(): void {
  monitorAuthCache.clear();
  seenEventIds.clear();
  loggedMissingWebhookSecret = false;
}

function isMonitorsKillSwitchSet(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env["CONTEXT_MONITORS_DISABLED"]?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

export function isMonitorsDisabled(env: Record<string, string | undefined> = process.env): boolean {
  if (isMonitorsKillSwitchSet(env)) return true;
  const enabled = env["CONTEXT_MONITORS_ENABLED"];
  return enabled !== "1" && enabled !== "true";
}

function emptySyncSummary(reason: MonitorSyncSummary["reason"], ok = true): MonitorSyncSummary {
  return {
    ok,
    reason,
    eligibleCompanies: 0,
    desiredMonitors: 0,
    existingBoomerMonitors: 0,
    ignoredNonBoomer: 0,
    created: 0,
    updated: 0,
    deleted: 0,
    unchanged: 0,
    errors: 0,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseJsonRecord(text: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function parseRemoteMonitorRecord(raw: unknown): RemoteMonitorRecord | null {
  const obj = asRecord(raw);
  if (!obj || typeof obj["id"] !== "string" || typeof obj["name"] !== "string") return null;

  const targetObj = asRecord(obj["target"]);
  const detectionObj = asRecord(obj["change_detection"]);
  const scheduleObj = asRecord(obj["schedule"]);
  const webhookObj = asRecord(obj["webhook"]);
  const retryObj = webhookObj ? asRecord(webhookObj["retry"]) : null;

  return {
    id: obj["id"],
    name: obj["name"],
    ...(typeof obj["status"] === "string" ? { status: obj["status"] } : {}),
    tags: toStringArray(obj["tags"]),
    ...(targetObj
      ? {
          target: {
            ...(typeof targetObj["type"] === "string" ? { type: targetObj["type"] } : {}),
            ...(typeof targetObj["url"] === "string" ? { url: targetObj["url"] } : {}),
            ...(typeof targetObj["instructions"] === "string"
              ? { instructions: targetObj["instructions"] }
              : {}),
          },
        }
      : {}),
    ...(detectionObj
      ? {
          change_detection: {
            ...(typeof detectionObj["type"] === "string" ? { type: detectionObj["type"] } : {}),
          },
        }
      : {}),
    ...(scheduleObj
      ? {
          schedule: {
            ...(typeof scheduleObj["type"] === "string" ? { type: scheduleObj["type"] } : {}),
            ...(typeof scheduleObj["frequency"] === "number"
              ? { frequency: scheduleObj["frequency"] }
              : {}),
            ...(typeof scheduleObj["unit"] === "string" ? { unit: scheduleObj["unit"] } : {}),
          },
        }
      : {}),
    ...(obj["webhook"] === null
      ? { webhook: null }
      : webhookObj
        ? {
            webhook: {
              ...(typeof webhookObj["url"] === "string" ? { url: webhookObj["url"] } : {}),
              ...(Array.isArray(webhookObj["events"])
                ? { events: toStringArray(webhookObj["events"]) }
                : {}),
              ...(retryObj ? { retry: retryObj } : {}),
            },
          }
        : {}),
  };
}

function hasSeenEventId(eventId: string, nowMs: number): boolean {
  for (const [key, seenAt] of seenEventIds) {
    if (nowMs < seenAt || nowMs - seenAt >= SEEN_EVENT_TTL_MS) {
      seenEventIds.delete(key);
    }
  }
  const seenAt = seenEventIds.get(eventId);
  if (seenAt === undefined) return false;
  // Refresh LRU order.
  seenEventIds.delete(eventId);
  seenEventIds.set(eventId, seenAt);
  return true;
}

function rememberSeenEventId(eventId: string, nowMs: number): void {
  if (seenEventIds.has(eventId)) {
    seenEventIds.delete(eventId);
  } else if (seenEventIds.size >= MAX_SEEN_EVENT_IDS) {
    const oldest = seenEventIds.keys().next().value;
    if (oldest !== undefined) seenEventIds.delete(oldest);
  }
  seenEventIds.set(eventId, nowMs);
}

export async function listBoomerMonitors(key: string): Promise<{
  ok: boolean;
  quota: boolean;
  status: number;
  monitors: RemoteMonitorRecord[];
}> {
  const monitors: RemoteMonitorRecord[] = [];
  const seenIds = new Set<string>();
  let cursor: string | null = null;

  try {
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const params = new URLSearchParams({ tags: MONITOR_SHARED_TAG, limit: "100" });
      if (cursor) params.set("cursor", cursor);

      const res = await contextRequest(`${CONTEXT_API}/monitors?${params.toString()}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(MONITOR_API_TIMEOUT_MS),
      });

      if (res.status === 402 || res.status === 429) {
        await res.body?.cancel();
        return { ok: false, quota: true, status: res.status, monitors: [] };
      }
      if (!res.ok) {
        await res.body?.cancel();
        return { ok: false, quota: false, status: res.status, monitors: [] };
      }

      const json = parseJsonRecord(await res.text());
      const rawList = json?.["data"];
      if (!Array.isArray(rawList)) {
        return { ok: false, quota: false, status: res.status, monitors: [] };
      }

      for (const item of rawList) {
        const parsed = parseRemoteMonitorRecord(item);
        if (!parsed || !hasBoomerMonitorTag(parsed.tags) || seenIds.has(parsed.id)) continue;
        seenIds.add(parsed.id);
        monitors.push(parsed);
      }

      const hasMore = json?.["has_more"] === true;
      const nextCursor = typeof json?.["next_cursor"] === "string" ? json["next_cursor"] : null;
      if (!hasMore || !nextCursor) break;
      cursor = nextCursor;
    }

    return { ok: true, quota: false, status: 200, monitors };
  } catch {
    return { ok: false, quota: false, status: 0, monitors: [] };
  }
}

export async function fetchMonitorById(
  monitorId: string,
  key: string,
): Promise<MonitorAuthRecord | null> {
  const res = await contextRequest(`${CONTEXT_API}/monitors/${encodeURIComponent(monitorId)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    signal: AbortSignal.timeout(MONITOR_API_TIMEOUT_MS),
  });
  if (res.status === 404) {
    await res.body?.cancel();
    return null;
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Monitor lookup failed with HTTP ${res.status}`);
  }

  const json = parseJsonRecord(await res.text());
  if (!json || typeof json["id"] !== "string") {
    throw new Error("Monitor lookup returned an invalid response");
  }
  const webhookObj = asRecord(json["webhook"]);
  const rawSecret = webhookObj?.["secret"];
  const webhookSecret = typeof rawSecret === "string" && rawSecret.length > 0 ? rawSecret : null;

  return {
    id: json["id"],
    name: typeof json["name"] === "string" ? json["name"] : "",
    tags: toStringArray(json["tags"]),
    webhookSecret,
    missingSecret: webhookSecret === null,
  };
}

async function createRemoteMonitor(
  payload: Record<string, unknown>,
  key: string,
): Promise<{ ok: boolean; quota: boolean; limitExceeded: boolean; status: number }> {
  try {
    const res = await contextRequest(`${CONTEXT_API}/monitors`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(MONITOR_API_TIMEOUT_MS),
    });

    if (res.status === 402 || res.status === 429) {
      await res.body?.cancel();
      return { ok: false, quota: true, limitExceeded: false, status: res.status };
    }
    if (!res.ok) {
      const json = parseJsonRecord(await res.text());
      return {
        ok: false,
        quota: false,
        limitExceeded: json?.["error_code"] === "MONITOR_LIMIT_EXCEEDED",
        status: res.status,
      };
    }

    await res.body?.cancel();
    return { ok: true, quota: false, limitExceeded: false, status: res.status };
  } catch {
    return { ok: false, quota: false, limitExceeded: false, status: 0 };
  }
}

async function updateRemoteMonitor(
  monitorId: string,
  patch: Record<string, unknown>,
  key: string,
): Promise<{ ok: boolean; quota: boolean; status: number }> {
  try {
    const res = await contextRequest(`${CONTEXT_API}/monitors/${encodeURIComponent(monitorId)}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(MONITOR_API_TIMEOUT_MS),
    });

    await res.body?.cancel();
    if (res.status === 402 || res.status === 429) {
      return { ok: false, quota: true, status: res.status };
    }
    return { ok: res.ok, quota: false, status: res.status };
  } catch {
    return { ok: false, quota: false, status: 0 };
  }
}

async function deleteRemoteMonitor(
  monitorId: string,
  key: string,
): Promise<{ ok: boolean; quota: boolean; status: number }> {
  try {
    const res = await contextRequest(`${CONTEXT_API}/monitors/${encodeURIComponent(monitorId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(MONITOR_API_TIMEOUT_MS),
    });

    await res.body?.cancel();
    if (res.status === 402 || res.status === 429) {
      return { ok: false, quota: true, status: res.status };
    }
    return { ok: res.ok || res.status === 404, quota: false, status: res.status };
  } catch {
    return { ok: false, quota: false, status: 0 };
  }
}

/** Reads up to 200 eligible companies (board/leaderboard first, then 14d lookups) and their monitor targets. */
export async function readEligibleMonitorTargets(
  supabase: AdminClient,
  nowMs = Date.now(),
): Promise<{ eligibleDomains: string[]; desiredMonitors: DesiredPageMonitor[] }> {
  const cutoff14d = new Date(nowMs - RECENT_USER_LOOKUP_DAYS * DAY_MS).toISOString();
  const completeQuery = () =>
    supabase
      .from("lookups")
      .select("domain")
      .eq("incomplete", false)
      .not("score", "is", null)
      .not("scored_at", "is", null);

  const [least, most, recent, leaderboardTop, recentAliases, recentLookups, leaderboardOverflow] =
    await Promise.all([
      completeQuery()
        .order("score", { ascending: true })
        .order("scored_at", { ascending: false })
        .limit(10),
      completeQuery()
        .order("score", { ascending: false })
        .order("scored_at", { ascending: false })
        .limit(10),
      completeQuery().order("scored_at", { ascending: false }).limit(10),
      completeQuery()
        .order("score", { ascending: true })
        .order("scored_at", { ascending: false })
        .limit(100),
      supabase
        .from("lookup_aliases")
        .select("domain, input, created_at")
        .gte("created_at", cutoff14d)
        .order("created_at", { ascending: false })
        .limit(400),
      supabase
        .from("lookups")
        .select("domain, created_at")
        .gte("created_at", cutoff14d)
        .order("created_at", { ascending: false })
        .limit(400),
      completeQuery()
        .order("score", { ascending: true })
        .order("scored_at", { ascending: false })
        .range(100, 199),
    ]);

  if (
    least.error ||
    most.error ||
    recent.error ||
    leaderboardTop.error ||
    recentAliases.error ||
    recentLookups.error ||
    leaderboardOverflow.error
  ) {
    throw (
      least.error ??
      most.error ??
      recent.error ??
      leaderboardTop.error ??
      recentAliases.error ??
      recentLookups.error ??
      leaderboardOverflow.error
    );
  }

  const extractDomains = (rows: Array<{ domain?: unknown }> | null | undefined): string[] =>
    (rows ?? [])
      .map((row) => row.domain)
      .filter((domain): domain is string => typeof domain === "string");

  const aliasRows = (recentAliases.data ?? []) as Array<{ domain?: unknown; input?: unknown }>;
  const nameSearchedAliasDomains: string[] = [];
  const otherAliasDomains: string[] = [];
  for (const row of aliasRows) {
    if (typeof row.domain !== "string") continue;
    if (typeof row.input === "string" && row.input.startsWith("name:")) {
      nameSearchedAliasDomains.push(row.domain);
    } else {
      otherAliasDomains.push(row.domain);
    }
  }

  const eligibleDomains = selectEligibleCompanies({
    boardDomains: [
      ...extractDomains(least.data),
      ...extractDomains(most.data),
      ...extractDomains(recent.data),
    ],
    leaderboardDomains: extractDomains(leaderboardTop.data),
    recentLookupDomains: [
      ...nameSearchedAliasDomains,
      ...otherAliasDomains,
      ...extractDomains(recentLookups.data),
    ],
    overflowLeaderboardDomains: extractDomains(leaderboardOverflow.data),
    cap: MONITOR_COMPANY_CAP,
  });

  if (eligibleDomains.length === 0) {
    return { eligibleDomains: [], desiredMonitors: [] };
  }

  const resultByDomain = new Map<string, Partial<BoomerResult>>();
  for (let i = 0; i < eligibleDomains.length; i += 100) {
    const batch = eligibleDomains.slice(i, i + 100);
    const res = await supabase.from("lookups").select("domain, result").in("domain", batch);
    if (res.error) throw res.error;
    for (const row of res.data ?? []) {
      if (typeof row.domain === "string" && row.result && typeof row.result === "object") {
        resultByDomain.set(row.domain, row.result as unknown as Partial<BoomerResult>);
      }
    }
  }

  const desiredMonitors: DesiredPageMonitor[] = [];
  for (const domain of eligibleDomains) {
    desiredMonitors.push(...extractCompanyMonitorTargets(domain, resultByDomain.get(domain)));
  }

  return { eligibleDomains, desiredMonitors };
}

/** Reconciles Context.dev page monitors during scheduled cron maintenance (<=10 creates/deletes per run). */
export async function syncPageMonitors(
  opts: { nowMs?: number; webhookUrl?: string; deadline?: number } = {},
): Promise<MonitorSyncSummary> {
  if (isMonitorsDisabled()) {
    return emptySyncSummary("disabled", true);
  }
  const key = process.env["CONTEXT_DEV_API_KEY"];
  if (!key) {
    return emptySyncSummary("missing_api_key", false);
  }

  const nowMs = opts.nowMs ?? Date.now();
  const webhookUrl = opts.webhookUrl ?? CONTEXT_MONITOR_WEBHOOK_URL;
  const leased = await withLease<MonitorSyncSummary>(
    "page-monitors-sync",
    180,
    async (supabase) => {
      const today = new Date(nowMs).toISOString().slice(0, 10);
      const { data: dailyRow, error: dailyError } = await supabase
        .from("auto_score_daily")
        .select("stopped_at")
        .eq("day", today)
        .maybeSingle();
      if (dailyError) {
        return emptySyncSummary("db_error", false);
      }
      if (dailyRow?.stopped_at) {
        return emptySyncSummary("provider_pause", true);
      }

      let targets: { eligibleDomains: string[]; desiredMonitors: DesiredPageMonitor[] };
      let listRes: Awaited<ReturnType<typeof listBoomerMonitors>>;
      try {
        [targets, listRes] = await Promise.all([
          readEligibleMonitorTargets(supabase, nowMs),
          listBoomerMonitors(key),
        ]);
      } catch {
        return emptySyncSummary("db_error", false);
      }

      if (listRes.quota) {
        await stopAutoScoreForDay(
          supabase,
          "context.dev returned 402 or 429 during page monitor sync",
        );
        return {
          ...emptySyncSummary("provider_quota", false),
          eligibleCompanies: targets.eligibleDomains.length,
          desiredMonitors: targets.desiredMonitors.length,
        };
      }
      if (!listRes.ok) {
        return {
          ...emptySyncSummary("list_failed", false),
          eligibleCompanies: targets.eligibleDomains.length,
          desiredMonitors: targets.desiredMonitors.length,
        };
      }

      const plan = planMonitorReconciliation(listRes.monitors, targets.desiredMonitors, {
        maxCreates: MONITOR_SYNC_MAX_CREATES,
        maxDeletes: MONITOR_SYNC_MAX_DELETES,
        maxUpdates: MONITOR_SYNC_MAX_UPDATES,
        webhookUrl,
      });

      const summary: MonitorSyncSummary = {
        ok: true,
        reason: "synced",
        eligibleCompanies: targets.eligibleDomains.length,
        desiredMonitors: targets.desiredMonitors.length,
        existingBoomerMonitors: listRes.monitors.length,
        ignoredNonBoomer: plan.ignoredNonBoomer,
        created: 0,
        updated: 0,
        deleted: 0,
        unchanged: plan.unchanged,
        errors: 0,
      };

      // A separate worker may have exhausted the provider quota during reconciliation.
      const canMutate = () =>
        canStartPaidBatch(supabase, opts.deadline ?? Infinity, MONITOR_API_TIMEOUT_MS, opts.nowMs);
      for (const monitor of plan.toDelete) {
        if (Date.now() + MONITOR_API_TIMEOUT_MS > (opts.deadline ?? Infinity)) break;
        if (!hasBoomerMonitorTag(monitor.tags)) continue;
        if (!(await canMutate())) return { ...summary, reason: "provider_pause" };
        const res = await deleteRemoteMonitor(monitor.id, key);
        if (res.quota) {
          await stopAutoScoreForDay(
            supabase,
            "context.dev returned 402 or 429 during page monitor sync",
          );
          return { ...summary, ok: false, reason: "provider_quota" };
        }
        if (res.ok) summary.deleted += 1;
        else summary.errors += 1;
      }

      for (const item of plan.toUpdate) {
        if (Date.now() + MONITOR_API_TIMEOUT_MS > (opts.deadline ?? Infinity)) break;
        if (!hasBoomerMonitorTag(item.existing.tags)) continue;
        if (!(await canMutate())) return { ...summary, reason: "provider_pause" };
        const res = await updateRemoteMonitor(item.existing.id, item.patch, key);
        if (res.quota) {
          await stopAutoScoreForDay(
            supabase,
            "context.dev returned 402 or 429 during page monitor sync",
          );
          return { ...summary, ok: false, reason: "provider_quota" };
        }
        if (res.ok) summary.updated += 1;
        else summary.errors += 1;
      }

      for (const desired of plan.toCreate) {
        if (Date.now() + MONITOR_API_TIMEOUT_MS > (opts.deadline ?? Infinity)) break;
        if (!(await canMutate())) return { ...summary, reason: "provider_pause" };
        const res = await createRemoteMonitor(buildCreateMonitorPayload(desired, webhookUrl), key);
        if (res.quota) {
          await stopAutoScoreForDay(
            supabase,
            "context.dev returned 402 or 429 during page monitor sync",
          );
          return { ...summary, ok: false, reason: "provider_quota" };
        }
        if (res.limitExceeded) {
          summary.errors += 1;
          break;
        }
        if (res.ok) summary.created += 1;
        else summary.errors += 1;
      }

      console.info(
        `[monitors] sync eligible=${summary.eligibleCompanies} desired=${summary.desiredMonitors} created=${summary.created} updated=${summary.updated} deleted=${summary.deleted} errors=${summary.errors} reason=${summary.reason}`,
      );
      return summary;
    },
  );

  return leased ?? emptySyncSummary("lease_busy", true);
}

/** Verifies Context.dev monitor webhook signatures and enqueues a normal-priority rescore with 24h debounce. */
export async function handleContextMonitorWebhook(
  request: Request,
  opts: { nowMs?: number } = {},
): Promise<Response> {
  if (isMonitorsKillSwitchSet()) {
    return Response.json({ ok: true, ignored: true, reason: "disabled" }, { status: 200 });
  }

  const nowMs = opts.nowMs ?? Date.now();
  let rawBytes: Uint8Array;
  try {
    rawBytes = new Uint8Array(await request.arrayBuffer());
  } catch {
    return Response.json({ ok: false, message: "Invalid request body" }, { status: 400 });
  }
  if (rawBytes.byteLength > MAX_WEBHOOK_BYTES) {
    return Response.json({ ok: false, message: "Payload too large" }, { status: 413 });
  }

  const signatureHeader = request.headers.get("x-context-signature");
  const parsedHeader = parseContextSignatureHeader(signatureHeader);
  if (!parsedHeader || !isSignatureTimestampWithinTolerance(parsedHeader.timestamp, nowMs)) {
    return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  let parsedBody: Record<string, unknown> | null = null;
  try {
    const rawText = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
    parsedBody = parseJsonRecord(rawText);
  } catch {
    return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  const monitorId = extractMonitorIdFromWebhook(parsedBody, request.headers);
  if (!parsedBody || !monitorId) {
    return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  const key = process.env["CONTEXT_DEV_API_KEY"];
  if (!key) {
    return Response.json({ ok: false, message: "Monitor provider unavailable" }, { status: 503 });
  }

  let monitorAuth: MonitorAuthRecord | null;
  try {
    monitorAuth = await monitorAuthCache.getOrLoad(
      monitorId,
      () => fetchMonitorById(monitorId, key),
      { now: nowMs },
    );
  } catch {
    return Response.json({ ok: false, message: "Unable to verify monitor" }, { status: 503 });
  }

  if (!monitorAuth) {
    return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }
  if (monitorAuth.missingSecret || !monitorAuth.webhookSecret) {
    if (!loggedMissingWebhookSecret) {
      loggedMissingWebhookSecret = true;
      console.error(
        "[monitors] Context.dev monitor API did not return webhook.secret; rejecting monitor webhooks.",
      );
    }
    return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  const sigResult = await verifyContextWebhookSignature(
    rawBytes,
    signatureHeader,
    monitorAuth.webhookSecret,
    nowMs,
  );
  if (!sigResult.valid) {
    return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  const bodyEvent = typeof parsedBody["event"] === "string" ? parsedBody["event"].trim() : "";
  const headerEvent = request.headers.get("x-context-event")?.trim() || null;
  if (!bodyEvent || (headerEvent && headerEvent !== bodyEvent)) {
    return Response.json({ ok: false, message: "Invalid event envelope" }, { status: 400 });
  }

  const bodyId = typeof parsedBody["id"] === "string" ? parsedBody["id"].trim() : "";
  const headerId = request.headers.get("x-context-id")?.trim() || null;
  if (bodyId && headerId && bodyId !== headerId) {
    return Response.json({ ok: false, message: "Invalid event envelope" }, { status: 400 });
  }
  const eventId = bodyId || headerId;
  if (!eventId) {
    return Response.json({ ok: false, message: "Invalid event envelope" }, { status: 400 });
  }

  if (bodyEvent !== "change.detected") {
    return Response.json({ ok: true, ignored: true, reason: "unsupported_event" }, { status: 200 });
  }

  const domain = hasBoomerMonitorTag(monitorAuth.tags)
    ? extractMonitorDomainFromTags(monitorAuth.tags)
    : null;
  if (!domain) {
    return Response.json(
      { ok: true, ignored: true, reason: "non_boomer_monitor" },
      { status: 200 },
    );
  }

  if (hasSeenEventId(eventId, nowMs)) {
    return Response.json({ ok: true, deduplicated: true, domain }, { status: 200 });
  }

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [lookupRes, queueRes] = await Promise.all([
      supabaseAdmin
        .from("lookups")
        .select("domain, name, scored_at, created_at")
        .eq("domain", domain)
        .maybeSingle(),
      supabaseAdmin
        .from("score_queue")
        .select("domain, company_name, status, updated_at, created_at")
        .eq("domain", domain)
        .maybeSingle(),
    ]);
    if (lookupRes.error || queueRes.error) {
      return Response.json({ ok: false, message: "Queue unavailable" }, { status: 503 });
    }

    const lookupRow = lookupRes.data as {
      domain?: string;
      name?: string | null;
      scored_at?: string | null;
      created_at?: string | null;
    } | null;
    const queueRow = queueRes.data as {
      domain?: string;
      company_name?: string | null;
      status?: string | null;
      updated_at?: string | null;
      created_at?: string | null;
    } | null;

    const debounce = shouldDebounceMonitorRescore({
      lookupScoredAt: lookupRow?.scored_at ?? null,
      lookupCreatedAt: lookupRow?.created_at ?? null,
      queueStatus: queueRow?.status ?? null,
      queueUpdatedAt: queueRow?.updated_at ?? null,
      queueCreatedAt: queueRow?.created_at ?? null,
      nowMs,
    });
    if (debounce.debounced) {
      rememberSeenEventId(eventId, nowMs);
      return Response.json(
        { ok: true, debounced: true, reason: debounce.reason, domain },
        { status: 200 },
      );
    }

    const companyName = lookupRow?.name?.trim() || queueRow?.company_name?.trim() || domain;
    const nowIso = new Date(nowMs).toISOString();
    const { error: enqueueError } = await upsertScoreQueueWithPriorityFallback(
      supabaseAdmin,
      [
        {
          domain,
          company_name: companyName,
          status: "queued",
          attempts: 0,
          last_error: null,
          priority: 100,
          updated_at: nowIso,
        },
      ],
      { onConflict: "domain" },
    );
    if (enqueueError) {
      return Response.json({ ok: false, message: "Queue write failed" }, { status: 503 });
    }

    rememberSeenEventId(eventId, nowMs);
    console.info(`[monitors] webhook enqueued domain=${domain} eventId=${eventId}`);
    return Response.json({ ok: true, enqueued: true, domain }, { status: 200 });
  } catch {
    return Response.json({ ok: false, message: "Queue unavailable" }, { status: 503 });
  }
}
