// Pure page-monitor planning, tag identity, URL extraction, webhook signature verification,
// and 24-hour rescore debounce helpers. Browser-safe, zero network or database I/O.
import type { BoomerResult } from "./scoring";
import { isSafePublicHttpsUrl } from "./status-page";
import { normalizePublicDomain } from "./trust-policy";

export const MONITOR_COMPANY_CAP = 200;
export const MONITOR_SYNC_MAX_CREATES = 10;
export const MONITOR_SYNC_MAX_DELETES = 10;
export const MONITOR_SYNC_MAX_UPDATES = 10;
export const MONITOR_SCHEDULE_INTERVAL_DAYS = 7;
export const MONITOR_WEBHOOK_TOLERANCE_SECONDS = 300;
export const MONITOR_RESCORE_DEBOUNCE_MS = 24 * 60 * 60 * 1000;
export const RECENT_USER_LOOKUP_DAYS = 14;

export const MONITOR_SHARED_TAG = "boomer-index";
export const MONITOR_DOMAIN_TAG_PREFIX = "domain:";
export const MONITOR_MAX_TAG_LENGTH = 50;
export const MONITOR_MAX_NAME_LENGTH = 200;

export const CANONICAL_PUBLIC_ORIGIN = "https://boomerindex.com";
export const CONTEXT_MONITOR_WEBHOOK_PATH = "/api/public/webhooks/context-monitor";
export const CONTEXT_MONITOR_WEBHOOK_URL = `${CANONICAL_PUBLIC_ORIGIN}${CONTEXT_MONITOR_WEBHOOK_PATH}`;

export const ADVISORY_MONITOR_INSTRUCTIONS =
  "Report only a newly published security advisory or CVE, or a changed fix date.";
export const STATUS_MONITOR_INSTRUCTIONS =
  "Report only a new or updated incident, outage or maintenance notice; ignore uptime percentages, timestamps and uptime bars.";

export type MonitorPageKind = "advisory" | "status";

export type DesiredPageMonitor = {
  key: string;
  domain: string;
  kind: MonitorPageKind;
  name: string;
  url: string;
  instructions: string;
  tags: [string, string];
};

export type RemoteMonitorRecord = {
  id: string;
  name: string;
  status?: string;
  tags?: string[];
  target?: {
    type?: string;
    url?: string;
    instructions?: string;
  };
  change_detection?: {
    type?: string;
  };
  schedule?: {
    type?: string;
    frequency?: number;
    unit?: string;
  };
  webhook?: {
    url?: string;
    events?: string[];
    retry?: Record<string, unknown>;
    secret?: string;
  } | null;
};

export type MonitorReconcilePlan = {
  toDelete: RemoteMonitorRecord[];
  toUpdate: Array<{
    existing: RemoteMonitorRecord;
    desired: DesiredPageMonitor;
    patch: Record<string, unknown>;
  }>;
  toCreate: DesiredPageMonitor[];
  unchanged: number;
  ignoredNonBoomer: number;
};

export type ParsedSignatureHeader = {
  timestamp: number;
  rawTimestamp: string;
  v1: string;
};

export type SignatureVerifyResult = {
  valid: boolean;
  reason?:
    | "missing_signature_or_secret"
    | "malformed_header"
    | "timestamp_out_of_tolerance"
    | "signature_mismatch";
};

const MONITOR_ID_RE = /^[a-zA-Z0-9_-]{3,128}$/;

export function monitorNameFor(domain: string, kind: MonitorPageKind): string {
  return `boomer:${domain}:${kind}`;
}

export function domainTagFor(domain: string): string {
  return `${MONITOR_DOMAIN_TAG_PREFIX}${domain}`;
}

export function hasBoomerMonitorTag(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes(MONITOR_SHARED_TAG);
}

export function extractMonitorDomainFromTags(
  tags: readonly string[] | null | undefined,
): string | null {
  if (!Array.isArray(tags)) return null;
  for (const rawTag of tags) {
    if (typeof rawTag !== "string" || !rawTag.startsWith(MONITOR_DOMAIN_TAG_PREFIX)) continue;
    const candidate = normalizePublicDomain(rawTag.slice(MONITOR_DOMAIN_TAG_PREFIX.length));
    if (candidate) return candidate;
  }
  return null;
}

export function parseBoomerMonitorIdentity(
  monitor: Pick<RemoteMonitorRecord, "name" | "tags">,
): { domain: string; kind: MonitorPageKind; key: string } | null {
  if (!hasBoomerMonitorTag(monitor.tags)) return null;
  const domain = extractMonitorDomainFromTags(monitor.tags);
  if (!domain) return null;
  if (monitor.name === monitorNameFor(domain, "advisory")) {
    return { domain, kind: "advisory", key: `${domain}:advisory` };
  }
  if (monitor.name === monitorNameFor(domain, "status")) {
    return { domain, kind: "status", key: `${domain}:status` };
  }
  return null;
}

export function normalizeMonitorPageUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || !isSafePublicHttpsUrl(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    parsed.hash = "";
    return parsed.href;
  } catch {
    return null;
  }
}

export function extractReliabilityStatusPageUrl(
  result: Partial<BoomerResult> | null | undefined,
): string | null {
  if (!Array.isArray(result?.metrics)) return null;
  const reliability = result.metrics.find((metric) => metric?.key === "reliability");
  if (!reliability || !Array.isArray(reliability.signals)) return null;
  for (const signal of reliability.signals) {
    if (typeof signal?.text !== "string" || !/^public status page\b/i.test(signal.text.trim())) {
      continue;
    }
    const cleanUrl = normalizeMonitorPageUrl(signal.sourceUrl);
    if (cleanUrl) return cleanUrl;
  }
  return null;
}

/** Extracts up to two monitor targets (advisory + status) from a stored lookup result. */
export function extractCompanyMonitorTargets(
  rawDomain: string,
  result: Partial<BoomerResult> | null | undefined,
): DesiredPageMonitor[] {
  const domain = normalizePublicDomain(rawDomain);
  if (!domain) return [];
  const dTag = domainTagFor(domain);
  const advName = monitorNameFor(domain, "advisory");
  const statusName = monitorNameFor(domain, "status");
  if (
    dTag.length > MONITOR_MAX_TAG_LENGTH ||
    advName.length > MONITOR_MAX_NAME_LENGTH ||
    statusName.length > MONITOR_MAX_NAME_LENGTH
  ) {
    return [];
  }

  const advisoryUrl =
    normalizeMonitorPageUrl(result?.discovery?.advisoryPageUrl) ??
    normalizeMonitorPageUrl(result?.vendorAdvisories?.pageUrl);
  const rawStatusUrl =
    normalizeMonitorPageUrl(result?.discovery?.statusPageUrl) ??
    extractReliabilityStatusPageUrl(result);
  const statusUrl = rawStatusUrl && rawStatusUrl !== advisoryUrl ? rawStatusUrl : null;

  const targets: DesiredPageMonitor[] = [];
  if (advisoryUrl) {
    targets.push({
      key: `${domain}:advisory`,
      domain,
      kind: "advisory",
      name: advName,
      url: advisoryUrl,
      instructions: ADVISORY_MONITOR_INSTRUCTIONS,
      tags: [MONITOR_SHARED_TAG, dTag],
    });
  }
  if (statusUrl) {
    targets.push({
      key: `${domain}:status`,
      domain,
      kind: "status",
      name: statusName,
      url: statusUrl,
      instructions: STATUS_MONITOR_INSTRUCTIONS,
      tags: [MONITOR_SHARED_TAG, dTag],
    });
  }
  return targets;
}

/** Selects up to `cap` de-duplicated domains: board/leaderboard first, then recent 14d lookups. */
export function selectEligibleCompanies(input: {
  boardDomains: readonly string[];
  leaderboardDomains: readonly string[];
  recentLookupDomains: readonly string[];
  overflowLeaderboardDomains?: readonly string[];
  cap?: number;
}): string[] {
  const cap = Math.max(0, Math.floor(input.cap ?? MONITOR_COMPANY_CAP));
  const out: string[] = [];
  const seen = new Set<string>();
  const ordered = [
    ...input.boardDomains,
    ...input.leaderboardDomains,
    ...input.recentLookupDomains,
    ...(input.overflowLeaderboardDomains ?? []),
  ];
  for (const raw of ordered) {
    if (out.length >= cap) break;
    const clean = normalizePublicDomain(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function buildCreateMonitorPayload(
  desired: DesiredPageMonitor,
  webhookUrl = CONTEXT_MONITOR_WEBHOOK_URL,
): Record<string, unknown> {
  return {
    name: desired.name,
    target: {
      type: "page",
      url: desired.url,
      instructions: desired.instructions,
    },
    change_detection: {
      type: "semantic",
    },
    schedule: {
      type: "interval",
      frequency: MONITOR_SCHEDULE_INTERVAL_DAYS,
      unit: "days",
    },
    tags: [...desired.tags],
    webhook: {
      url: webhookUrl,
      events: ["change.detected"],
      retry: {},
    },
  };
}

export function buildUpdateMonitorPatch(
  existing: RemoteMonitorRecord,
  desired: DesiredPageMonitor,
  webhookUrl = CONTEXT_MONITOR_WEBHOOK_URL,
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};

  const existingUrl = normalizeMonitorPageUrl(existing.target?.url);
  if (
    existing.target?.type !== "page" ||
    existingUrl !== desired.url ||
    existing.target?.instructions !== desired.instructions ||
    existing.change_detection?.type !== "semantic"
  ) {
    patch["target"] = {
      type: "page",
      url: desired.url,
      instructions: desired.instructions,
    };
    patch["change_detection"] = {
      type: "semantic",
    };
  }

  if (
    existing.schedule?.type !== "interval" ||
    existing.schedule?.frequency !== MONITOR_SCHEDULE_INTERVAL_DAYS ||
    existing.schedule?.unit !== "days"
  ) {
    patch["schedule"] = {
      type: "interval",
      frequency: MONITOR_SCHEDULE_INTERVAL_DAYS,
      unit: "days",
    };
  }

  const events = existing.webhook?.events;
  const webhookMatches =
    existing.webhook?.url === webhookUrl &&
    Array.isArray(events) &&
    events.length === 1 &&
    events[0] === "change.detected";
  if (!webhookMatches) {
    // Only send webhook on drift so an existing signing secret stays intact.
    patch["webhook"] = {
      url: webhookUrl,
      events: ["change.detected"],
      retry: {},
    };
  }

  if (existing.name !== desired.name) {
    patch["name"] = desired.name;
  }

  const existingTags = Array.isArray(existing.tags) ? existing.tags : [];
  const tagsMatch =
    existingTags.length === desired.tags.length &&
    desired.tags.every((tag) => existingTags.includes(tag));
  if (!tagsMatch) {
    patch["tags"] = [...desired.tags];
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

/** Plans bounded deletes, updates, and creates, ignoring any monitor without the `boomer-index` tag. */
export function planMonitorReconciliation(
  existingMonitors: readonly RemoteMonitorRecord[],
  desiredMonitors: readonly DesiredPageMonitor[],
  opts: {
    maxCreates?: number;
    maxDeletes?: number;
    maxUpdates?: number;
    webhookUrl?: string;
  } = {},
): MonitorReconcilePlan {
  const webhookUrl = opts.webhookUrl ?? CONTEXT_MONITOR_WEBHOOK_URL;
  const maxCreates = Math.max(0, Math.floor(opts.maxCreates ?? MONITOR_SYNC_MAX_CREATES));
  const maxDeletes = Math.max(0, Math.floor(opts.maxDeletes ?? MONITOR_SYNC_MAX_DELETES));
  const maxUpdates = Math.max(0, Math.floor(opts.maxUpdates ?? MONITOR_SYNC_MAX_UPDATES));

  const desiredByKey = new Map<string, DesiredPageMonitor>();
  for (const desired of desiredMonitors) {
    if (!desiredByKey.has(desired.key)) {
      desiredByKey.set(desired.key, desired);
    }
  }

  const matchedByKey = new Map<
    string,
    { existing: RemoteMonitorRecord; desired: DesiredPageMonitor }
  >();
  const deleteCandidates: RemoteMonitorRecord[] = [];
  let ignoredNonBoomer = 0;

  for (const monitor of existingMonitors) {
    if (!hasBoomerMonitorTag(monitor.tags)) {
      ignoredNonBoomer += 1;
      continue;
    }
    const identity = parseBoomerMonitorIdentity(monitor);
    if (!identity) {
      deleteCandidates.push(monitor);
      continue;
    }
    const desired = desiredByKey.get(identity.key);
    if (!desired || matchedByKey.has(identity.key)) {
      deleteCandidates.push(monitor);
      continue;
    }
    matchedByKey.set(identity.key, { existing: monitor, desired });
  }

  const updateCandidates: Array<{
    existing: RemoteMonitorRecord;
    desired: DesiredPageMonitor;
    patch: Record<string, unknown>;
  }> = [];
  let unchanged = 0;

  for (const { existing, desired } of matchedByKey.values()) {
    const patch = buildUpdateMonitorPatch(existing, desired, webhookUrl);
    if (patch) {
      updateCandidates.push({ existing, desired, patch });
    } else {
      unchanged += 1;
    }
  }

  const createCandidates: DesiredPageMonitor[] = [];
  for (const desired of desiredByKey.values()) {
    if (!matchedByKey.has(desired.key)) {
      createCandidates.push(desired);
    }
  }

  deleteCandidates.sort((a, b) => a.id.localeCompare(b.id));
  updateCandidates.sort((a, b) => a.existing.id.localeCompare(b.existing.id));

  return {
    toDelete: deleteCandidates.slice(0, maxDeletes),
    toUpdate: updateCandidates.slice(0, maxUpdates),
    toCreate: createCandidates.slice(0, maxCreates),
    unchanged,
    ignoredNonBoomer,
  };
}

export function parseContextSignatureHeader(
  header: string | null | undefined,
): ParsedSignatureHeader | null {
  if (typeof header !== "string" || !header.trim()) return null;
  const parts: Record<string, string> = Object.create(null);
  for (const segment of header.split(",")) {
    const trimmed = segment.trim();
    if (!trimmed) return null;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) return null;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!key || !val || val.includes("=") || Object.hasOwn(parts, key)) return null;
    parts[key] = val;
  }
  const rawTimestamp = parts["t"] ?? "";
  const v1 = parts["v1"] ?? "";
  if (!/^[0-9]{1,12}$/.test(rawTimestamp) || !/^[a-f0-9]{64}$/i.test(v1)) {
    return null;
  }
  const timestamp = Number(rawTimestamp);
  if (!Number.isFinite(timestamp)) return null;
  return { timestamp, rawTimestamp, v1: v1.toLowerCase() };
}

export function isSignatureTimestampWithinTolerance(
  timestampSeconds: number,
  nowMs = Date.now(),
  toleranceSeconds = MONITOR_WEBHOOK_TOLERANCE_SECONDS,
): boolean {
  if (!Number.isFinite(timestampSeconds) || !Number.isFinite(nowMs)) return false;
  return Math.abs(nowMs / 1000 - timestampSeconds) <= toleranceSeconds;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength || a.byteLength === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/** Verifies `X-Context-Signature` against raw request bytes and signing secret using constant-time comparison. */
export async function verifyContextWebhookSignature(
  rawBody: Uint8Array | ArrayBufferView,
  signatureHeader: string | null | undefined,
  secret: string | null | undefined,
  nowMs = Date.now(),
  toleranceSeconds = MONITOR_WEBHOOK_TOLERANCE_SECONDS,
): Promise<SignatureVerifyResult> {
  const bodyBytes =
    rawBody instanceof Uint8Array
      ? rawBody
      : ArrayBuffer.isView(rawBody)
        ? new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength)
        : null;
  if (!signatureHeader || !secret || !bodyBytes) {
    return { valid: false, reason: "missing_signature_or_secret" };
  }
  const parsed = parseContextSignatureHeader(signatureHeader);
  if (!parsed) {
    return { valid: false, reason: "malformed_header" };
  }
  if (!isSignatureTimestampWithinTolerance(parsed.timestamp, nowMs, toleranceSeconds)) {
    return { valid: false, reason: "timestamp_out_of_tolerance" };
  }

  const encoder = new TextEncoder();
  const prefix = encoder.encode(`${parsed.rawTimestamp}.`);
  const signedPayload = new Uint8Array(prefix.byteLength + bodyBytes.byteLength);
  signedPayload.set(prefix, 0);
  signedPayload.set(bodyBytes, prefix.byteLength);

  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await globalThis.crypto.subtle.sign("HMAC", cryptoKey, signedPayload);
  const expected = new Uint8Array(digest);
  const actual = hexToBytes(parsed.v1);
  if (!actual) return { valid: false, reason: "malformed_header" };
  return timingSafeBytesEqual(actual, expected)
    ? { valid: true }
    : { valid: false, reason: "signature_mismatch" };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function extractMonitorIdFromWebhook(
  payload: unknown,
  headers?: Headers | null,
): string | null {
  const root = asRecord(payload);
  const data = asRecord(root?.["data"]);
  const change = asRecord(data?.["change"]);
  const run = asRecord(data?.["run"]);
  const monitor = asRecord(root?.["monitor"]);
  const dataMonitor = asRecord(data?.["monitor"]);

  const candidates = [
    change?.["monitor_id"],
    run?.["monitor_id"],
    headers?.get("x-context-monitor-id"),
    root?.["monitor_id"],
    monitor?.["id"],
    data?.["monitor_id"],
    dataMonitor?.["id"],
  ];

  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (MONITOR_ID_RE.test(trimmed)) return trimmed;
  }
  return null;
}

export function shouldDebounceMonitorRescore(input: {
  lookupScoredAt?: string | null;
  lookupCreatedAt?: string | null;
  queueStatus?: string | null;
  queueUpdatedAt?: string | null;
  queueCreatedAt?: string | null;
  nowMs?: number;
  debounceMs?: number;
}): {
  debounced: boolean;
  reason: "recent_rescore" | "already_running" | "recent_enqueue" | null;
} {
  const nowMs = input.nowMs ?? Date.now();
  const debounceMs = input.debounceMs ?? MONITOR_RESCORE_DEBOUNCE_MS;
  const withinWindow = (iso: string | null | undefined): boolean => {
    if (!iso) return false;
    const ts = Date.parse(iso);
    return Number.isFinite(ts) && nowMs - ts < debounceMs;
  };

  if (withinWindow(input.lookupScoredAt) || withinWindow(input.lookupCreatedAt)) {
    return { debounced: true, reason: "recent_rescore" };
  }
  if (input.queueStatus === "running") {
    return { debounced: true, reason: "already_running" };
  }
  if (
    (input.queueStatus === "queued" || input.queueStatus === "failed") &&
    (withinWindow(input.queueUpdatedAt) || withinWindow(input.queueCreatedAt))
  ) {
    return { debounced: true, reason: "recent_enqueue" };
  }
  return { debounced: false, reason: null };
}
