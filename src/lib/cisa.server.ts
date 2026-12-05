import type { CisaKevItem } from "./official-records";

const CISA_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
const CISA_CACHE_MS = 6 * 3_600_000;
let cached: { fetchedAt: number; items: CisaKevItem[] } | null = null;
let inFlight: Promise<CisaKevItem[] | null> | null = null;

// Shared by feed ingest and visitor lookups. No key; failed refreshes return no data.
export async function loadCisaCatalog(): Promise<CisaKevItem[] | null> {
  if (cached && Date.now() - cached.fetchedAt < CISA_CACHE_MS) return cached.items;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const response = await fetch(CISA_URL, { signal: AbortSignal.timeout(30_000), redirect: "manual" });
      if (!response.ok) return null;
      const payload = (await response.json()) as { vulnerabilities?: unknown };
      if (!Array.isArray(payload.vulnerabilities)) return null;
      const items: CisaKevItem[] = [];
      for (const raw of payload.vulnerabilities) {
        if (!raw || typeof raw !== "object") continue;
        const value = raw as Record<string, unknown>;
        const cveID = value["cveID"];
        const vendorProject = value["vendorProject"];
        const vulnerabilityName = value["vulnerabilityName"];
        const dateAdded = value["dateAdded"];
        if (
          typeof cveID !== "string" ||
          typeof vendorProject !== "string" ||
          typeof vulnerabilityName !== "string" ||
          typeof dateAdded !== "string"
        ) continue;
        items.push({
          cveID,
          vendorProject,
          product: typeof value["product"] === "string" ? value["product"] : "",
          vulnerabilityName,
          dateAdded,
        });
      }
      cached = { fetchedAt: Date.now(), items };
      return items;
    } catch {
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
