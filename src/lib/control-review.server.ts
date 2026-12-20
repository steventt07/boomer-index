import { UNVERIFIED_CONTROL_POINTS } from "./scoring-v10";
import { ANNUAL_CONTROLS } from "./annual-controls.server";
import { CURRENT_METHOD_VERSION, SHADOW_METHOD_VERSION } from "./history";
import { type BoomerResult, type Signal, combine, scoreSecurity } from "./scoring";
import { SEC_CIKS } from "./sec-ciks";

// Reviewed citations that failed to establish a company-wide security program.
// Some describe a different organization, a supplier, a non-security certificate
// or a generic privacy notice. This does not establish that controls are absent.
const insufficientSources: Record<string, string[]> = {
  "avnet.com": [
    "https://www.avnet.com/americas/about-avnet/certifications/quality-certifications/",
  ],
  "boomerindex.com": ["https://boomerindex.com/"],
  "colgatepalmolive.com": ["https://www.upguard.com/security-report/colgatepalmolive"],
  "dana.com": [
    "https://www.dana.com/contentassets/d9f93a4b22964450907bfbee720eaaa2/additional-governance-disclosures-230316-r6.pdf",
  ],
  "danaher.com": ["https://hackerone.com/danaheru"],
  "davita.com": ["https://www.davita.com/privacy-policy/"],
  "devonenergy.com": ["https://www.devonenergy.com/sustainability/cybersecurity"],
  "duke-energy.com": ["https://www.duke-energy.com/legal/privacy"],
  "energytransfer.com": [
    "https://bugbounty.fyi/programs/energy",
    "https://getenergy.com/trust-center/vulnerability-disclosure",
  ],
  "entergy.com": ["https://www.openbugbounty.org/reports/440400/"],
  "farmers.com": ["https://www.farmers.com/privacy-center/"],
  "fcx.com": ["https://www.openbugbounty.org/reports/435753/"],
  "gd.com": [
    "https://investorrelations.gd.com/news/press-release-details/2019/NSA-Certifies-General-Dynamics-Battlefield-Encryptor/default.aspx",
  ],
  "goodyear.com": [
    "https://www.board-cybersecurity.com/governance/tracker/goodyear-tire-and-rubber",
    "https://www.goodyear.com/",
  ],
  "gxo.com": ["https://www.dqsglobal.com/en/customer-database/gxo-logistics-supply-chain,-inc17"],
  "hess.com": ["https://hackerone.com/hesscorporation"],
  "ingredion.com": [
    "https://www.ingredion.com/content/dam/ingredion/technical-documents/na/ISO%209001%20Certificate%20Winston%20-Salem.pdf",
  ],
  "jbhunt.com": ["https://www.jbhunt.com/our-company/security"],
  "kenvue.com": ["https://www.kenvue.com/"],
  "mgmresorts.com": [
    "https://www.mgmresorts.com/en/company/focused/corporate-responsibility-disclosures.html",
  ],
  "paramount.com": ["https://legal.paramount.com/security-and-privacy"],
  "progressive.com": ["https://www.progressive.com/privacy/"],
  "rgare.com": [
    "https://www.rgare.com/our-company/media/press-releases/press-releases-detail/2021/03/03/aura-next-completes-soc-2-type-ii-examination",
  ],
  "sherwin-williams.com": ["https://hackerone.com/sherwinwilliams"],
  "sonicautomotive.com": ["https://www.sonicautomotive.com/privacy.htm"],
  "thorindustries.com": ["https://www.thorindustries.com/"],
  "tjx.com": ["https://hackerone.com/tjx"],
  "xcelenergy.com": ["https://hackerone.com/xcelenergymn"],
};
const annualByDomain = new Map<string, (typeof ANNUAL_CONTROLS)[number]>(
  ANNUAL_CONTROLS.map((record) => [record[0], record]),
);
const descriptions = {
  training: "security awareness training",
  response: "incident response procedures",
  exercises: "incident response exercises",
  monitoring: "ongoing security monitoring",
  assessments: "security risk assessments",
};
const REVIEW_DAY = "2026-12-16";
const lifetime = 548 * 86_400_000;

export function reviewedAnnualControl(domain: string, now: number) {
  const row = annualByDomain.get(domain);
  if (!row || !Number.isFinite(now) || now < Date.parse(REVIEW_DAY)) return null;
  const [, issuer, cik, filedOn, kind, url] = row;
  const age = now - Date.parse(filedOn);
  if (!Number.isFinite(age) || age < 0 || age > lifetime) return null;
  if (SEC_CIKS[domain] && SEC_CIKS[domain] !== cik) return null;
  if (
    !url.startsWith(`https://www.sec.gov/Archives/edgar/data/${cik}/`) ||
    !/\/\d{18}\/[\w-]+\.htm$/.test(url)
  )
    return null;
  return { issuer, cik, filedOn, reviewedOn: REVIEW_DAY, url, control: descriptions[kind] };
}

// Direct publications verified separately from annual filings. These use the
// existing v10 program rules. No certification or bounty has been inferred.
const programs = new Map<string, { url: string; type: "vdp" | "trust" }>([
  [
    "securian.com",
    {
      type: "trust",
      url: "https://www.securian.com/about-us/sustainability/inspiring-trust/cybersecurity-and-data-privacy.html",
    },
  ],
  [
    "westernsouthern.com",
    {
      type: "trust",
      url: "https://www.westernsouthern.com/about/corporate-responsibility/customers",
    },
  ],
  [
    "boomerindex.com",
    { type: "vdp", url: "https://github.com/steventt07/boomer-index/blob/main/SECURITY.md" },
  ],
]);

function isControl(s: Signal) {
  return /^(?:Certifications:|Has a bug bounty|No public bug bounty|Public trust \/ security page|Verified (?:bug bounty|vulnerability disclosure)|FedRAMP Authorized)/.test(
    s.text,
  );
}

// A retry must have affirmative evidence for this organization. A generic
// privacy page, a negative search result or a namesake cannot establish it.
function supportsRecovery(s: Signal, domain: string) {
  if (/^(Verified (bug bounty|vulnerability disclosure)|FedRAMP Authorized)/.test(s.text))
    return true;
  try {
    const url = new URL(s.sourceUrl);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    if (url.hostname !== domain && !url.hostname.endsWith("." + domain)) return false;
    if (/^Certifications:/.test(s.text))
      return /\b(SOC\s*2|ISO\s*(?:\/\s*IEC\s*)?27001|FedRAMP|TISAX|CMMC)\b/i.test(s.text);
    return (
      /^(Has a bug bounty|Public trust)/.test(s.text) &&
      /trust|securit|disclosure|bug[-_]?bounty|vulnerability/i.test(
        url.hostname.slice(0, -domain.length) + url.pathname,
      )
    );
  } catch {
    return false;
  }
}

// V10.1 is a public evidence overlay. Do not mutate the paired v9/v10 record,
// apply the old incident floor, reuse confidential trial fields, or award points
// for a filing. A disclosure establishes eligibility only.
export function withReviewedControls(
  base: BoomerResult,
  now: number,
  recovering = false,
  upgradeVersion = true,
): BoomerResult {
  if (base.methodVersion !== SHADOW_METHOD_VERSION) return base;
  const current = upgradeVersion ? { ...base, methodVersion: CURRENT_METHOD_VERSION } : { ...base };
  const domain = base.company.domain;
  const sec = base.metrics.find((m) => m.key === "security");
  if (!sec || base.confirmedIncident || now < Date.parse(REVIEW_DAY)) return current;
  const rejected = Object.hasOwn(insufficientSources, domain) ? insufficientSources[domain]! : [];
  const unsupported = (s: Signal) =>
    isControl(s) &&
    (rejected.includes(s.sourceUrl) || (recovering && !supportsRecovery(s, domain)));
  const revoked = sec.signals.some(unsupported);
  const keep = sec.signals.filter((s) => !unsupported(s));
  if (!sec.noData && sec.score !== null && !revoked) return current;
  // Mixed evidence must be checked as a set before reusing its numeric credits.
  const direct = now - Date.parse(REVIEW_DAY) <= lifetime ? programs.get(domain) : undefined;
  const annual = reviewedAnnualControl(domain, now);
  if (!revoked && !annual && !direct) return current;

  let value: number | null = null;
  let explanation = "No qualifying security program or confirmed direct impact could be verified.";
  const signals = keep.filter((s) => !isControl(s));
  if (direct) {
    const program = scoreSecurity(
      {
        security_program:
          direct.type === "trust"
            ? { trust_page_url: direct.url }
            : { bug_bounty_or_vdp: true, sources: [direct.url] },
      },
      [],
      now,
    );
    value = program.score;
    signals.push(...program.signals);
    explanation =
      "Scored from the company’s published security policy. See the cited source for its scope.";
  } else if (annual) {
    // Same unknown-control allowance as v10. The issuer has established an
    // implemented control, but none of the 13 + 14 + 8 credits are verified.
    value = UNVERIFIED_CONTROL_POINTS;
    explanation =
      "Limited evidence. A matched annual report describes an implemented control. No credit was given for a trust center, certification or disclosure program.";
    signals.push({
      text: `SEC Form 10-K · ${annual.issuer} reported ${annual.control} (${annual.filedOn}).`,
      sourceUrl: annual.url,
    });
  }
  const metrics = base.metrics.map((m) =>
    m.key === "security"
      ? { ...m, score: value, noData: value === null, explanation, signals }
      : { ...m },
  );
  const combined = combine(metrics);
  return {
    ...current,
    ...combined,
    rawScore: combined.incomplete ? null : combined.score,
    metrics,
    ...(annual && !direct ? { annualControl: annual } : {}),
  };
}
