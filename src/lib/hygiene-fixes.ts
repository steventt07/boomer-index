// Pure RFC/DNS hygiene remediation generator. No network, no I/O.
import type { HygieneOfficialRecords } from "./hygiene";
import { normalizePublicDomain } from "./trust-policy";

export type HygieneCheckKey = "DMARC" | "SPF" | "security.txt" | "CAA" | "DNSSEC";

export type HygieneCheckStatus = "pass" | "warn" | "fail" | "unknown";

export type HygieneRemediationItem = {
  check: HygieneCheckKey;
  status: HygieneCheckStatus;
  pointsLost: number;
  maxPoints: number;
  title: string;
  recommendation: string;
  snippet?: string;
};

function cleanDomainLabel(raw: string): string {
  return (
    normalizePublicDomain(raw) ??
    (raw
      .trim()
      .toLowerCase()
      .replace(/^www\./, "") ||
      "example.com")
  );
}

function hardenSpfRaw(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "v=spf1 -all";
  if (/(?:^|\s)-all(?:\s|$)/i.test(trimmed)) return trimmed;
  if (/(?:^|\s)[~+?]?all(?:\s|$)/i.test(trimmed)) {
    return trimmed.replace(/(^|\s)[~+?]?all(?=\s|$)/gi, "$1-all");
  }
  return `${trimmed} -all`;
}

export function buildHygieneRemediation(
  domain: string,
  records: HygieneOfficialRecords,
  now = new Date(),
): HygieneRemediationItem[] {
  const clean = cleanDomainLabel(domain);
  const expiresIso = new Date(
    Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate(), 0, 0, 0),
  )
    .toISOString()
    .replace(".000Z", "Z");

  const items: HygieneRemediationItem[] = [];

  // 1. DMARC (max 35)
  if (!records.dmarc) {
    items.push({
      check: "DMARC",
      status: "unknown",
      pointsLost: 0,
      maxPoints: 35,
      title: "DMARC check unavailable",
      recommendation: "Could not resolve _dmarc TXT record from public DoH resolvers right now.",
    });
  } else {
    const p = records.dmarc.policy;
    if (p === "reject") {
      items.push({
        check: "DMARC",
        status: "pass",
        pointsLost: 0,
        maxPoints: 35,
        title: "DMARC enforces p=reject",
        recommendation:
          "Published DMARC record instructs receiving MTAs to reject unauthenticated mail.",
      });
    } else {
      const pointsLost = p === "quarantine" ? 10 : p === "none" ? 25 : 35;
      const snippet = `_dmarc.${clean} TXT "v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s; pct=100; rua=mailto:dmarc@${clean}"`;
      items.push({
        check: "DMARC",
        status: p === "quarantine" ? "warn" : "fail",
        pointsLost,
        maxPoints: 35,
        title:
          p === "quarantine"
            ? "DMARC set to p=quarantine"
            : p === "none"
              ? "DMARC in monitor-only mode (p=none)"
              : "Missing _dmarc TXT record",
        recommendation:
          p === "quarantine"
            ? "Upgrade p=quarantine to p=reject after verifying legitimate senders pass DKIM/SPF alignment."
            : "Publish an enforced DMARC TXT policy with p=reject to block direct-domain spoofing.",
        snippet,
      });
    }
  }

  // 2. SPF (max 25)
  if (!records.spf) {
    items.push({
      check: "SPF",
      status: "unknown",
      pointsLost: 0,
      maxPoints: 25,
      title: "SPF check unavailable",
      recommendation: "Could not resolve apex TXT records from public DoH resolvers right now.",
    });
  } else {
    const p = records.spf.policy;
    if (p === "strict") {
      items.push({
        check: "SPF",
        status: "pass",
        pointsLost: 0,
        maxPoints: 25,
        title: "SPF enforces hard fail (-all)",
        recommendation: "Apex SPF record strictly rejects unauthorized sending hosts.",
      });
    } else {
      const pointsLost = p === "soft" ? 8 : p === "permissive" ? 20 : 25;
      const hardened = records.spf.raw ? hardenSpfRaw(records.spf.raw) : "v=spf1 -all";
      const snippet = `${clean} TXT "${hardened.replace(/"/g, '\\"')}"`;
      items.push({
        check: "SPF",
        status: p === "soft" ? "warn" : "fail",
        pointsLost,
        maxPoints: 25,
        title:
          p === "soft"
            ? "SPF uses soft fail (~all)"
            : p === "permissive"
              ? "SPF is permissive (+all / ?all / missing all)"
              : "Missing v=spf1 apex TXT record",
        recommendation:
          p === "missing"
            ? "Publish a strict SPF record terminating with -all (or `v=spf1 -all` if the domain sends no email)."
            : "Tighten the existing SPF mechanism terminator from ~all/?all/+all to strict hard-fail -all.",
        snippet,
      });
    }
  }

  // 3. RFC 9116 security.txt (max 15)
  if (!records.securityTxt) {
    items.push({
      check: "security.txt",
      status: "unknown",
      pointsLost: 0,
      maxPoints: 15,
      title: "security.txt check unavailable",
      recommendation: `Could not reach https://${clean}/.well-known/security.txt right now.`,
    });
  } else {
    const s = records.securityTxt.status;
    if (s === "valid") {
      items.push({
        check: "security.txt",
        status: "pass",
        pointsLost: 0,
        maxPoints: 15,
        title: "Valid RFC 9116 security.txt published",
        recommendation: records.securityTxt.expiresAt
          ? `Includes Contact and future Expires (${records.securityTxt.expiresAt.slice(0, 10)}).`
          : "Includes Contact and future Expires timestamp.",
      });
    } else {
      const pointsLost = s === "incomplete" ? 7 : s === "expired" ? 12 : 15;
      const snippet = [
        `Contact: mailto:security@${clean}`,
        `Expires: ${expiresIso}`,
        `Preferred-Languages: en`,
        `Canonical: https://${clean}/.well-known/security.txt`,
      ].join("\n");
      items.push({
        check: "security.txt",
        status: s === "incomplete" ? "warn" : "fail",
        pointsLost,
        maxPoints: 15,
        title:
          s === "incomplete"
            ? "security.txt missing Expires field"
            : s === "expired"
              ? "security.txt Expires date has passed"
              : "Missing /.well-known/security.txt",
        recommendation:
          s === "incomplete" || s === "expired"
            ? "Update your RFC 9116 security.txt file with an ISO 8601 Expires timestamp at least 6–12 months ahead."
            : `Serve an RFC 9116 file at https://${clean}/.well-known/security.txt so researchers have a verified intake channel.`,
        snippet,
      });
    }
  }

  // 4. DNS CAA (max 15)
  if (!records.caa) {
    items.push({
      check: "CAA",
      status: "unknown",
      pointsLost: 0,
      maxPoints: 15,
      title: "CAA check unavailable",
      recommendation: "Could not resolve CAA records from public DoH resolvers right now.",
    });
  } else if (records.caa.count > 0) {
    items.push({
      check: "CAA",
      status: "pass",
      pointsLost: 0,
      maxPoints: 15,
      title: "DNS CAA restricts certificate issuance",
      recommendation: records.caa.issuers.length
        ? `Authorized CAs: ${records.caa.issuers.slice(0, 5).join(", ")}.`
        : `${records.caa.count} CAA record${records.caa.count === 1 ? "" : "s"} present.`,
    });
  } else {
    const snippet = `${clean} CAA 0 issue "letsencrypt.org"\n${clean} CAA 0 issuewild ";"`;
    items.push({
      check: "CAA",
      status: "fail",
      pointsLost: 15,
      maxPoints: 15,
      title: "No DNS CAA records restricting CA issuance",
      recommendation:
        "Add CAA records listing your approved Certificate Authorities so unauthorized CAs cannot issue certificates for your domain.",
      snippet,
    });
  }

  // 5. DNSSEC (max 10)
  if (typeof records.dnssec !== "boolean") {
    items.push({
      check: "DNSSEC",
      status: "unknown",
      pointsLost: 0,
      maxPoints: 10,
      title: "DNSSEC check unavailable",
      recommendation: "Could not verify DNSSEC AD validation bit right now.",
    });
  } else if (records.dnssec) {
    items.push({
      check: "DNSSEC",
      status: "pass",
      pointsLost: 0,
      maxPoints: 10,
      title: "DNSSEC validated (AD bit set)",
      recommendation: "Public DoH resolver validated DNSSEC signatures for the apex zone.",
    });
  } else {
    items.push({
      check: "DNSSEC",
      status: "fail",
      pointsLost: 10,
      maxPoints: 10,
      title: "DNSSEC not enabled",
      recommendation:
        "Enable DNSSEC zone signing at your DNS host (Cloudflare, Route 53, NS1) and publish the DS delegation record at your registrar.",
    });
  }

  return items;
}
