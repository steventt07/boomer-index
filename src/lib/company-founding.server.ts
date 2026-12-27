import { contextRequest } from "./boomer.server";
// Server caller for context.dev company search (POST /v1/company/search, fast mode, 2 credits).
// Failures/timeouts degrade cleanly to unknown (null); 402/429 surfaces quota status.
import {
  CONTEXT_DEV_COMPANY_SEARCH_URL,
  parseCompanySearchFoundingYear,
  type FoundingYearRecord,
} from "./company-founding";

export const COMPANY_SEARCH_TIMEOUT_MS = 15_000;

export type CompanyFoundingFetchResult = {
  ok: boolean;
  quota: boolean;
  status: number;
  record: FoundingYearRecord | null;
};

export async function fetchCompanyFoundingYear(
  companyName: string,
  domain: string,
  key: string,
  now = Date.now(),
): Promise<CompanyFoundingFetchResult> {
  const trimmedName = companyName.trim();
  const cleanDomain = domain.trim();
  if (!cleanDomain || !key) {
    return { ok: false, quota: false, status: 0, record: null };
  }
  const query =
    trimmedName && trimmedName.toLowerCase() !== cleanDomain.toLowerCase()
      ? `${trimmedName} (${cleanDomain})`
      : cleanDomain;

  try {
    const res = await contextRequest(CONTEXT_DEV_COMPANY_SEARCH_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, mode: "fast" }),
      signal: AbortSignal.timeout(COMPANY_SEARCH_TIMEOUT_MS),
    });

    if (res.status === 402 || res.status === 429) {
      return { ok: false, quota: true, status: res.status, record: null };
    }
    if (!res.ok) {
      return { ok: false, quota: false, status: res.status, record: null };
    }

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, quota: false, status: res.status, record: null };
    }

    const record = parseCompanySearchFoundingYear(parsed, cleanDomain, now);
    return { ok: true, quota: false, status: res.status, record };
  } catch {
    return { ok: false, quota: false, status: 0, record: null };
  }
}
