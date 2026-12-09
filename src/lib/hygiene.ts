export type DmarcPolicy = "reject" | "quarantine" | "none" | "missing";

export type SpfPolicy = "strict" | "soft" | "permissive" | "missing";

export type SecurityTxtStatus = "valid" | "expired" | "incomplete" | "missing";

export type HygieneOfficialRecords = {
  dmarc: { policy: DmarcPolicy; raw: string | null } | null;
  spf: { policy: SpfPolicy; raw: string | null } | null;
  caa: { count: number; issuers: string[] } | null;
  dnssec: boolean | null;
  securityTxt: {
    status: SecurityTxtStatus;
    expiresAt: string | null;
    hasContact: boolean;
    hasCanonical: boolean;
  } | null;
};

export type DohTxtResult = {
  ok: boolean;
  records: string[];
  ad: boolean;
};

export type DohCaaResult = {
  ok: boolean;
  records: string[];
  issuers: string[];
  ad: boolean;
};

function normalizeTxtData(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  // DNS JSON endpoints often wrap TXT chunks in matching quotes, e.g. `"v=spf1 " "-all"`.
  const quotedChunks = [...trimmed.matchAll(/"((?:\\.|[^"\\])*)"/g)];
  if (quotedChunks.length > 0 && /^"(?:\\.|[^"\\])*"(?:\s+"(?:\\.|[^"\\])*")*$/.test(trimmed)) {
    return quotedChunks
      .map((m) => (m[1] ?? "").replace(/\\"/g, '"').replace(/\\\\/g, "\\"))
      .join("")
      .trim();
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isValidDohPayload(json: unknown): json is {
  Status: number;
  AD?: unknown;
  Answer?: unknown;
} {
  if (!json || typeof json !== "object" || Array.isArray(json)) return false;
  const status = (json as Record<string, unknown>)["Status"];
  // Only treat standard DNS NOERROR (0) or NXDOMAIN (3) as authoritative answers.
  // Arbitrary JSON payloads such as `{ data: [] }` in mocked environments return ok: false.
  return typeof status === "number" && (status === 0 || status === 3);
}

export function extractDohTxtAnswers(json: unknown): DohTxtResult {
  if (!isValidDohPayload(json)) {
    return { ok: false, records: [], ad: false };
  }
  const ad = json.AD === true;
  if (json.Status === 3 || !Array.isArray(json.Answer)) {
    return { ok: true, records: [], ad };
  }
  const records: string[] = [];
  for (const item of json.Answer) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec["type"] !== 16 || typeof rec["data"] !== "string") continue;
    const normalized = normalizeTxtData(rec["data"]);
    if (normalized) records.push(normalized);
  }
  return { ok: true, records, ad };
}

function decodeHexCaa(data: string): { tag: string; value: string } | null {
  const match = data.trim().match(/^\\#\s+\d+\s+([0-9a-fA-F\s]+)$/);
  if (!match?.[1]) return null;
  const hex = match[1].replace(/\s+/g, "");
  if (hex.length < 6 || hex.length % 2 !== 0) return null;
  const bytes: number[] = [];
  for (let i = 0; i < hex.length; i += 2) {
    const byte = Number.parseInt(hex.slice(i, i + 2), 16);
    if (Number.isNaN(byte)) return null;
    bytes.push(byte);
  }
  const tagLen = bytes[1] ?? 0;
  if (tagLen <= 0 || 2 + tagLen > bytes.length) return null;
  const tag = String.fromCharCode(...bytes.slice(2, 2 + tagLen)).toLowerCase();
  const value = String.fromCharCode(...bytes.slice(2 + tagLen)).trim();
  return { tag, value };
}

function extractCaaIssuer(data: string): string | null {
  const trimmed = data.trim();
  const presentation = trimmed.match(/^\d+\s+(issue|issuewild|iodef)\s+"?([^"\s;]+)"?/i);
  if (presentation?.[1] && presentation[2]) {
    const tag = presentation[1].toLowerCase();
    if (tag === "issue" || tag === "issuewild") {
      const val = presentation[2].trim().toLowerCase();
      return val && val !== ";" ? val : null;
    }
    return null;
  }
  const decoded = decodeHexCaa(trimmed);
  if (decoded && (decoded.tag === "issue" || decoded.tag === "issuewild")) {
    const clean = decoded.value.replace(/^"|"$/g, "").split(";")[0]?.trim().toLowerCase();
    return clean ? clean : null;
  }
  return null;
}

export function extractDohCaaAnswers(json: unknown): DohCaaResult {
  if (!isValidDohPayload(json)) {
    return { ok: false, records: [], issuers: [], ad: false };
  }
  const ad = json.AD === true;
  if (json.Status === 3 || !Array.isArray(json.Answer)) {
    return { ok: true, records: [], issuers: [], ad };
  }
  const records: string[] = [];
  const issuers = new Set<string>();
  for (const item of json.Answer) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec["type"] !== 257 || typeof rec["data"] !== "string") continue;
    const raw = rec["data"].trim();
    if (!raw) continue;
    records.push(raw);
    const issuer = extractCaaIssuer(raw);
    if (issuer) issuers.add(issuer);
  }
  return { ok: true, records, issuers: [...issuers], ad };
}

export function parseDmarcRecord(records: string[]): { policy: DmarcPolicy; raw: string | null } {
  const match = records.find((r) => /^\s*v=DMARC1(?:\s*;|\s|$)/i.test(r));
  if (!match) {
    return { policy: "missing", raw: null };
  }
  const policyMatch = match.match(/(?:^|[;\s])p\s*=\s*(reject|quarantine|none)\b/i);
  const policy = (policyMatch?.[1]?.toLowerCase() as DmarcPolicy | undefined) ?? "none";
  return { policy, raw: match };
}

export function parseSpfRecord(records: string[]): { policy: SpfPolicy; raw: string | null } {
  const match = records.find((r) => /^\s*v=spf1(?:\s|$)/i.test(r));
  if (!match) {
    return { policy: "missing", raw: null };
  }
  if (/(?:^|\s)-all(?:\s|$)/i.test(match)) {
    return { policy: "strict", raw: match };
  }
  if (/(?:^|\s)~all(?:\s|$)/i.test(match)) {
    return { policy: "soft", raw: match };
  }
  if (/(?:^|\s)[+?]?all(?:\s|$)/i.test(match)) {
    return { policy: "permissive", raw: match };
  }
  // RFC 7208 redirect= delegates policy to another domain when no explicit `all` exists.
  if (/(?:^|\s)redirect=\S+/i.test(match)) {
    return { policy: "soft", raw: match };
  }
  return { policy: "permissive", raw: match };
}

export function parseSecurityTxt(
  raw: string,
  now = new Date(),
): {
  status: SecurityTxtStatus;
  expiresAt: string | null;
  hasContact: boolean;
  hasCanonical: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("<") || /^\s*(?:<!doctype|<html\b)/i.test(trimmed)) {
    return { status: "missing", expiresAt: null, hasContact: false, hasCanonical: false };
  }

  let hasContact = false;
  let hasCanonical = false;
  let expiresAt: string | null = null;
  let hasValidExpires = false;

  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (!val) continue;
    if (key === "contact") {
      hasContact = true;
    } else if (key === "canonical") {
      hasCanonical = true;
    } else if (key === "expires" && !hasValidExpires) {
      const parsedMs = Date.parse(val);
      if (Number.isFinite(parsedMs)) {
        expiresAt = new Date(parsedMs).toISOString();
        hasValidExpires = true;
      }
    }
  }

  if (!hasContact) {
    return { status: "missing", expiresAt: null, hasContact: false, hasCanonical };
  }
  if (!hasValidExpires || !expiresAt) {
    return { status: "incomplete", expiresAt: null, hasContact: true, hasCanonical };
  }
  if (Date.parse(expiresAt) <= now.getTime()) {
    return { status: "expired", expiresAt, hasContact: true, hasCanonical };
  }
  return { status: "valid", expiresAt, hasContact: true, hasCanonical };
}
