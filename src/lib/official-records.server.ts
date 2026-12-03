// Fetches NVD and SEC records for a domain. Failures return null (no data), never a penalty.
import { NVD_SAMPLE, NVD_WINDOW_DAYS, mergeNvd, nvdSources, parseNvd, parseSecIncidents, secCik } from "./official-records";
import type { OfficialRecords } from "./scoring";

const SEC_UA = "BoomerIndex admin@boomer-index.lovable.app";

async function getJson(url: string, headers: Record<string, string>, ms = 15_000): Promise<unknown | null> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(ms) });
    if (!res.ok) {
      console.warn(`[official] ${new URL(url).hostname} returned ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (e) {
    console.warn(`[official] ${new URL(url).hostname} failed`, e instanceof Error ? e.message : e);
    return null;
  }
}

async function fetchNvdSource(source: string, now: number) {
  const key = process.env["NVD_API_KEY"];
  const headers: Record<string, string> = key ? { apiKey: key } : {};
  const iso = (t: number) => new Date(t).toISOString().replace("Z", "+00:00").replace(/\.\d{3}/, ".000");
  const base = `https://services.nvd.nist.gov/rest/json/cves/2.0?sourceIdentifier=${encodeURIComponent(source)}&pubStartDate=${encodeURIComponent(iso(now - NVD_WINDOW_DAYS * 86_400_000))}&pubEndDate=${encodeURIComponent(iso(now))}`;
  // Oldest CVEs in the window first: NVD has usually finished tagging their references by then.
  const page = await getJson(`${base}&resultsPerPage=${NVD_SAMPLE}&startIndex=0`, headers, 20_000);
  return page ? parseNvd(page as Parameters<typeof parseNvd>[0]) : null;
}

export async function fetchOfficialRecords(domain: string, now: number): Promise<OfficialRecords> {
  const sources = nvdSources(domain);
  const cik = secCik(domain);
  const [nvdParts, secJson] = await Promise.all([
    Promise.all(sources.map((s) => fetchNvdSource(s, now))),
    cik ? getJson(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`, { "User-Agent": SEC_UA }) : Promise.resolve(null),
  ]);
  const ok = nvdParts.filter((p): p is NonNullable<typeof p> => p !== null);
  return {
    nvd: sources.length && ok.length === sources.length ? mergeNvd(ok) : null,
    sec: cik && secJson ? parseSecIncidents(secJson as Parameters<typeof parseSecIncidents>[0], cik, now) : null,
  };
}
