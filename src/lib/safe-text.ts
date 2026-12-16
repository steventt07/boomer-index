// Pure third-party text sanitization helpers for UI rendering. Browser-safe: no DOM or I/O.

export const DEFAULT_SAFE_TEXT_MAX = 500;

function isUnsafeInvisibleOrControl(cp: number): boolean {
  if (cp <= 0x08 || cp === 0x0b || cp === 0x0c || (cp >= 0x0e && cp <= 0x1f)) return true;
  if (cp >= 0x7f && cp <= 0x9f) return true;
  if (cp === 0x00ad || cp === 0x034f || cp === 0x061c || cp === 0x180e || cp === 0xfeff) {
    return true;
  }
  if (
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2069)
  ) {
    return true;
  }
  if (cp >= 0xe0000 && cp <= 0xe007f) return true;
  if (cp >= 0xe0100 && cp <= 0xe01ef) return true;
  return false;
}

function stripInvisibleChars(input: string): string {
  let out = "";
  for (const ch of input) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && !isUnsafeInvisibleOrControl(cp)) {
      out += ch;
    }
  }
  return out;
}

function stripHtmlMarkup(input: string): string {
  let text = input;
  for (let pass = 0; pass < 5; pass++) {
    const next = text
      .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
      .replace(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/gi, " ")
      .replace(/<!DOCTYPE[^>]*>/gi, " ")
      .replace(/<\?[\s\S]*?(?:\?>|$)/g, " ")
      .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
      .replace(/<\/?[a-zA-Z](?:[^>"']|"[^"]*"|'[^']*')*(?:>|$)/g, " ");
    if (next === text) break;
    text = next;
  }
  return text;
}

function capLength(input: string, maxLength: number): string {
  if (!Number.isFinite(maxLength) || maxLength <= 0) return "";
  const limit = Math.floor(maxLength);
  if (input.length <= limit) return input;
  const chars = Array.from(input);
  if (chars.length <= limit) return input;
  if (limit === 1) return chars[0] ?? "";
  return `${chars
    .slice(0, limit - 1)
    .join("")
    .trimEnd()}…`;
}

/**
 * Strips HTML markup/comments, zero-width and bidi/control characters,
 * collapses whitespace, and caps length for safe plain-text UI rendering.
 */
export function sanitizeText(
  raw: string | null | undefined,
  maxLength = DEFAULT_SAFE_TEXT_MAX,
): string {
  if (typeof raw !== "string") return "";
  const stripped = stripHtmlMarkup(stripInvisibleChars(raw));
  const collapsed = stripped.replace(/[\s\u00a0\u2028\u2029]+/g, " ").trim();
  return capLength(collapsed, maxLength);
}

/**
 * Sanitizes an optional third-party string, returning undefined when empty.
 */
export function sanitizeOptionalText(
  raw: string | null | undefined,
  maxLength = DEFAULT_SAFE_TEXT_MAX,
): string | undefined {
  const cleaned = sanitizeText(raw, maxLength);
  return cleaned || undefined;
}

/**
 * Sanitizes multiline code/DNS snippets while preserving safe line breaks.
 */
export function sanitizeMultilineText(raw: string | null | undefined, maxLength = 1200): string {
  if (typeof raw !== "string") return "";
  const stripped = stripHtmlMarkup(stripInvisibleChars(raw));
  const normalizedLines = stripped
    .replace(/\r\n?|\u2028|\u2029/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return capLength(normalizedLines, maxLength);
}

/**
 * Strips invisible/bidi/control chars and caps length without altering raw JSON/XML syntax.
 */
export function sanitizeRawPreview(raw: string | null | undefined, maxLength = 20_000): string {
  if (typeof raw !== "string") return "";
  const cleaned = stripInvisibleChars(raw).trim();
  return capLength(cleaned, maxLength);
}

/**
 * Recursively sanitizes string leaves inside JSON-serializable payloads (e.g. JSON-LD).
 */
export function sanitizeJsonValue<T>(value: T, maxLength = DEFAULT_SAFE_TEXT_MAX): T {
  if (typeof value === "string") {
    return sanitizeText(value, maxLength) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item, maxLength)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = sanitizeJsonValue(val, maxLength);
    }
    return out as T;
  }
  return value;
}
