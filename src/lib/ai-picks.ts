// What Claude and ChatGPT picked when we asked them what to buy. Pure, browser-safe.
// The answers are a saved snapshot. They never reach scoring and nothing here asks an AI again.
import data from "./ai-picks-data.json";

export type PickTopic = {
  id: string;
  title: string;
  /** The three companies we set out to count, by the name AI uses. They show even with no picks. */
  lookedFor: string[];
  /** Of those, the ones no full answer mentions, not even outside its picks. */
  neverNamed: string[];
  /** Each answer is the assistant's own list, word for word, best first. */
  questions: { ask: string; claude: string[]; chatgpt: string[] }[];
};
export const AI_PICKS: { askedOn: string; topics: PickTopic[] } = data;

// Different names for one company. Separate brands of one owner stay apart.
const SAME: Record<string, string[]> = {
  "Patriot Software": ["Patriot", "Patriot Payroll"],
  ADP: ["ADP RUN"],
  Square: ["Square Payroll"],
  Toast: ["Toast Payroll"],
  "Google Analytics": ["Google Analytics 4"],
  Heap: ["Contentsquare (Heap)"],
  "Shopify Payments": ["Shopify"],
  Intercom: ["Intercom (Fin)", "Fin (Intercom)", "Fin"],
  Freshdesk: ["Freshworks"],
  Salesforce: ["Salesforce Service Cloud"],
  HubSpot: ["HubSpot Service Hub"],
  Cisco: ["Cisco Meraki"],
  Ubiquiti: ["Ubiquiti UniFi"],
  "Juniper Networks": ["HPE Juniper Networking", "HPE Juniper Networks"],
  "Erie Insurance": ["Erie"],
  AAA: ["Auto Club of Southern California", "AAA of Southern California"],
  "Delta Air Lines": ["Delta"],
  "United Airlines": ["United"],
  "Southwest Airlines": ["Southwest"],
  "Alaska Airlines": ["Alaska"],
  "American Airlines": ["American"],
  JetBlue: ["JetBlue Airways"],
  Allegiant: ["Allegiant Air"],
  Frontier: ["Frontier Airlines"],
  "Home Depot": ["The Home Depot"],
  "AJ Madison": ["A.J. Madison"],
  Ally: ["Ally Bank"],
  "Capital One": ["Capital One 360"],
  Axos: ["Axos Bank"],
  "Charles Schwab": ["Charles Schwab Bank"],
};
const ONE_NAME = new Map(
  Object.entries(SAME).flatMap(([name, others]) => others.map((other) => [other, name] as const)),
);

/** One name per company, however the answer wrote it. */
export function pickName(raw: string): string {
  const name = raw.trim().replaceAll("’", "'");
  const known = ONE_NAME.get(name);
  if (known) return known;
  // "USAA (if eligible)" and "Delta Air Lines (SkyMiles)"
  const bare = name.replace(/\s*\(.*\)$/, "");
  return ONE_NAME.get(bare) ?? bare;
}

export type PickRow = {
  name: string;
  /** Answers that list it. */
  listed: number;
  /** Answers that put it first. */
  first: number;
  /** Its best place in any answer. Null when it was never picked. */
  best: number | null;
};

export const answersOf = (topic: PickTopic): string[] =>
  topic.questions.flatMap((question) => [...question.claude, ...question.chatgpt]);

/** Every company in a topic, most picked first. The ones we looked for are always in it. */
export function countPicks(topic: PickTopic): PickRow[] {
  const rows = new Map<string, PickRow>(
    topic.lookedFor.map((name) => [name, { name, listed: 0, first: 0, best: null }]),
  );
  for (const answer of answersOf(topic)) {
    // A name counts once per answer, at its best place.
    const names = answer.split(",").map(pickName);
    for (const name of new Set(names)) {
      const place = names.indexOf(name) + 1;
      const row = rows.get(name) ?? { name, listed: 0, first: 0, best: null };
      rows.set(name, {
        name,
        listed: row.listed + 1,
        first: row.first + (place === 1 ? 1 : 0),
        best: Math.min(row.best ?? place, place),
      });
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.listed - a.listed || b.first - a.first || a.name.localeCompare(b.name, "en"),
  );
}

const SHOWN = 8;
/** The rows worth a table: the most picked, and the companies we looked for wherever they came. */
export const topPicks = (topic: PickTopic): PickRow[] =>
  countPicks(topic).filter((row, i) => i < SHOWN || topic.lookedFor.includes(row.name));

export const placeLabel = (best: number | null): string =>
  best === null ? "Never picked" : (["1st", "2nd", "3rd"][best - 1] ?? `${best}th`);

/** Companies in our own index, so a reader can get from a pick to its report. */
const REPORTS: Record<string, string> = {
  ADP: "adp.com",
  "Alaska Airlines": "alaskaair.com",
  Allstate: "allstate.com",
  Ally: "ally.com",
  Amplitude: "amplitude.com",
  "Auto-Owners": "auto-owners.com",
  "Bank of America": "bankofamerica.com",
  "Best Buy": "bestbuy.com",
  "Capital One": "capitalone.com",
  "Check Point": "checkpoint.com",
  Cisco: "cisco.com",
  Costco: "costco.com",
  Deel: "deel.com",
  "Delta Air Lines": "delta.com",
  "Erie Insurance": "erieinsurance.com",
  Ford: "ford.com",
  Fortinet: "fortinet.com",
  Gusto: "gusto.com",
  "Home Depot": "homedepot.com",
  Intercom: "intercom.com",
  "Lowe's": "lowes.com",
  Mixpanel: "mixpanel.com",
  Nationwide: "nationwide.com",
  "Palo Alto Networks": "paloaltonetworks.com",
  PayPal: "paypal.com",
  PostHog: "posthog.com",
  Rippling: "rippling.com",
  Salesforce: "salesforce.com",
  SonicWall: "sonicwall.com",
  "Southwest Airlines": "southwest.com",
  "State Farm": "statefarm.com",
  Stripe: "stripe.com",
  Tesla: "tesla.com",
  Travelers: "travelers.com",
  USAA: "usaa.com",
  "United Airlines": "united.com",
  "Wells Fargo": "wellsfargo.com",
  Zammad: "zammad.com",
  Zendesk: "zendesk.com",
};
export const reportDomain = (name: string): string | null => REPORTS[name] ?? null;
