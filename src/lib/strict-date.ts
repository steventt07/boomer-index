// Strict calendar-day parsing. Pure: browser-safe, zero network/I/O.
// Rejects placeholders (XX, ??, TBD, unknown), partial dates, impossible calendar dates, and future dates.

const PLACEHOLDER_RE = /\b(?:xx|tbd|tba|unknown|n\/a)\b|\?\?/i;
const RANGE_RE = /\s+to\s+|\s+[–—]\s+/i;

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const MONTH_PATTERN =
  "january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec";
const MDY_RE = new RegExp(
  `^(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})$`,
  "i",
);
const DMY_RE = new RegExp(
  `^(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_PATTERN})\\.?,?\\s+(\\d{4})$`,
  "i",
);
const RFC2822_RE = new RegExp(
  `^(?:(?:mon|tue|wed|thu|fri|sat|sun),\\s*)?(\\d{1,2})\\s+(${MONTH_PATTERN})\\s+(\\d{4})\\s+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?(?:\\s*(UTC|GMT|[+-]\\d{4}))?$`,
  "i",
);

function formatValidCalendarDay(year: number, monthZeroBased: number, day: number): string | null {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(monthZeroBased) ||
    !Number.isInteger(day) ||
    year < 1970 ||
    year > 2100 ||
    monthZeroBased < 0 ||
    monthZeroBased > 11 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const ts = Date.UTC(year, monthZeroBased, day);
  const check = new Date(ts);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== monthZeroBased ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return check.toISOString().slice(0, 10);
}

function todayUtcDay(nowMs: number): string {
  const ref = Number.isFinite(nowMs) ? nowMs : Date.now();
  return new Date(ref).toISOString().slice(0, 10);
}

function withinNotFuture(day: string | null, nowMs: number): string | null {
  if (!day) return null;
  return day <= todayUtcDay(nowMs) ? day : null;
}

/**
 * Parses an explicit, complete calendar date into canonical `YYYY-MM-DD`, or `null` for
 * placeholders, partial/year-only dates, impossible calendar dates, or future dates.
 */
export function parseStrictDay(raw: unknown, nowMs: number = Date.now()): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_RE.test(trimmed) || RANGE_RE.test(trimmed)) return null;

  // 1. ISO date (`YYYY-MM-DD`) or ISO datetime (`YYYY-MM-DD[T ]HH:MM[:SS[.sss]][Z|±HH:?MM| UTC| GMT]`)
  const isoMatch =
    /^(\d{4})-(\d{2})-(\d{2})(?:([T\s])(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2}))?)?$/i.exec(
      trimmed,
    );
  if (isoMatch) {
    const calendarDay = formatValidCalendarDay(
      Number(isoMatch[1]),
      Number(isoMatch[2]) - 1,
      Number(isoMatch[3]),
    );
    if (!calendarDay) return null;
    if (!isoMatch[4]) {
      return withinNotFuture(calendarDay, nowMs);
    }
    const hour = Number(isoMatch[5]);
    const min = Number(isoMatch[6]);
    const sec = isoMatch[7] ? Number(isoMatch[7]) : 0;
    if (hour > 23 || min > 59 || sec > 59) return null;
    const tzRaw = isoMatch[9]?.trim().toUpperCase();
    if (!tzRaw || tzRaw === "Z" || tzRaw === "UTC" || tzRaw === "GMT") {
      return withinNotFuture(calendarDay, nowMs);
    }
    const tzNorm = /^[+-]\d{4}$/.test(tzRaw) ? `${tzRaw.slice(0, 3)}:${tzRaw.slice(3)}` : tzRaw;
    const isoNorm = `${calendarDay}T${isoMatch[5]}:${isoMatch[6]}:${isoMatch[7] ?? "00"}${tzNorm}`;
    const ts = Date.parse(isoNorm);
    if (!Number.isFinite(ts)) return null;
    const resolvedDay = new Date(ts).toISOString().slice(0, 10);
    return withinNotFuture(resolvedDay, nowMs);
  }

  // 2. Slash `YYYY/M/D` or `YYYY/MM/DD`
  const slashMatch = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(trimmed);
  if (slashMatch) {
    return withinNotFuture(
      formatValidCalendarDay(
        Number(slashMatch[1]),
        Number(slashMatch[2]) - 1,
        Number(slashMatch[3]),
      ),
      nowMs,
    );
  }

  // 3. Written `Month D, YYYY` or `D Month YYYY`
  const mdyMatch = MDY_RE.exec(trimmed);
  if (mdyMatch) {
    const month = MONTH_INDEX[mdyMatch[1]!.toLowerCase()];
    if (month === undefined) return null;
    return withinNotFuture(
      formatValidCalendarDay(Number(mdyMatch[3]), month, Number(mdyMatch[2])),
      nowMs,
    );
  }

  const dmyMatch = DMY_RE.exec(trimmed);
  if (dmyMatch) {
    const month = MONTH_INDEX[dmyMatch[2]!.toLowerCase()];
    if (month === undefined) return null;
    return withinNotFuture(
      formatValidCalendarDay(Number(dmyMatch[3]), month, Number(dmyMatch[1])),
      nowMs,
    );
  }

  // 4. RFC 2822 / RSS `pubDate`
  const rfcMatch = RFC2822_RE.exec(trimmed);
  if (rfcMatch) {
    const dayNum = Number(rfcMatch[1]);
    const month = MONTH_INDEX[rfcMatch[2]!.toLowerCase()];
    const year = Number(rfcMatch[3]);
    const hour = Number(rfcMatch[4]);
    const min = Number(rfcMatch[5]);
    const sec = rfcMatch[6] ? Number(rfcMatch[6]) : 0;
    if (month === undefined || hour > 23 || min > 59 || sec > 59) return null;
    const calendarDay = formatValidCalendarDay(year, month, dayNum);
    if (!calendarDay) return null;
    const tzRaw = rfcMatch[7]?.trim().toUpperCase();
    if (!tzRaw || tzRaw === "UTC" || tzRaw === "GMT") {
      return withinNotFuture(calendarDay, nowMs);
    }
    const tzNorm = `${tzRaw.slice(0, 3)}:${tzRaw.slice(3)}`;
    const hh = String(hour).padStart(2, "0");
    const mm = String(min).padStart(2, "0");
    const ss = String(sec).padStart(2, "0");
    const ts = Date.parse(`${calendarDay}T${hh}:${mm}:${ss}${tzNorm}`);
    if (!Number.isFinite(ts)) return null;
    return withinNotFuture(new Date(ts).toISOString().slice(0, 10), nowMs);
  }

  return null;
}

/** Converts a strict `YYYY-MM-DD` day string into a UTC midnight epoch timestamp. */
export function strictDayToUtcMs(day: string | null): number | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}
