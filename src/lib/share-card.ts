// Pure share-card SVG, shields-style SVG badge, and Markdown generator. No network, no I/O.
import { metricEvidence, unscoredLabel } from "./metric-evidence";
import { companyPagePath } from "./company-seo";
import { compareDeltaHeadline } from "./compare-seo";
import { displayDate } from "./display-date";
import { CURRENT_METHOD_VERSION } from "./history";
import { cookedLevel } from "./levels";
import { assessEvidence } from "./public-metrics";
import {
  assessReviewPending,
  assessThinEvidence,
  REVIEW_PENDING_BADGE,
  REVIEW_PENDING_LINE,
  THIN_EVIDENCE_TAG,
} from "./review-pending";
import type { BoomerResult, MetricKey } from "./scoring";
import type { StackAuditResult } from "./stack-audit";

const METRIC_LABELS: Record<MetricKey, string> = {
  toolTiers: "Tool tiers",
  security: "Security posture",
  rateOfChange: "Rate of change",
  hygiene: "Email & web hygiene",
  vulnerabilities: "Vulnerabilities fixed",
  deployment: "Time to deployment",
  reliability: "Reliability",
  agentic: "Agentic readiness",
};

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// sRGB hex interpolation matching 0=fresh (green) -> 50=medium (ember) -> 100=cooked (red)
// so standalone SVG rasterizers (Canvas/Slack/GitHub) render identically to CSS.
export function heatHex(score: number): string {
  const s = Math.max(0, Math.min(100, score));
  const lerp = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);
  const hex = (r: number, g: number, b: number) =>
    `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  if (s <= 50) {
    const t = s / 50;
    return hex(lerp(22, 234, t), lerp(163, 88, t), lerp(74, 12, t));
  }
  const t = (s - 50) / 50;
  return hex(lerp(234, 220, t), lerp(88, 38, t), lerp(12, 38, t));
}

function truncateText(value: string, maxLen: number): string {
  return value.length <= maxLen ? value : `${value.slice(0, maxLen - 1)}…`;
}

export function buildScoreCardSvg(
  r: BoomerResult,
  opts: { theme?: "light" | "dark"; omitEmoji?: boolean } = {},
): string {
  const dark = opts.theme === "dark";
  const palette = dark
    ? {
        bg: "#171411",
        card: "#211c18",
        fg: "#f6f1ea",
        muted: "#aba095",
        border: "#3b322b",
        track: "#302822",
        ember: "#ea6d35",
      }
    : {
        bg: "#f8f4ec",
        card: "#fffdf9",
        fg: "#231c16",
        muted: "#6e6156",
        border: "#e5ddd2",
        track: "#ede6dc",
        ember: "#df5b26",
      };

  const level = !r.incomplete && r.score !== null ? cookedLevel(r.score) : null;
  const review = level ? assessReviewPending(r) : { pending: false, reasons: [], details: [] };
  const thin = assessThinEvidence(r);
  const accent = level && r.score !== null ? heatHex(r.score) : palette.muted;
  const pillColor = review.pending ? "#b45309" : accent;
  const pillWidth = review.pending ? 284 : 246;
  const evidence = assessEvidence(r);
  const researchedDate = displayDate(r.researchedAt);
  const isCurrentMethod = r.methodVersion === CURRENT_METHOD_VERSION;
  const methodFooter = isCurrentMethod
    ? CURRENT_METHOD_VERSION
    : r.methodVersion
      ? `scored under ${r.methodVersion}`
      : "scored under legacy method";
  const footerMethod = escapeXml(truncateText(r.methodVersion ?? "legacy", 24));
  const name = escapeXml(truncateText(r.company.name, 30));
  const domain = escapeXml(truncateText(r.company.domain, 42));
  const industry = escapeXml(truncateText(r.industry ?? "Uncategorized", 28));
  const initial = escapeXml(r.company.name.trim().slice(0, 1).toUpperCase() || "?");
  const blurb = escapeXml(
    truncateText(
      review.pending
        ? REVIEW_PENDING_LINE
        : level
          ? level.blurb
          : "Public security data unavailable for an overall score.",
      56,
    ),
  );
  const verdict = escapeXml(
    level
      ? review.pending
        ? REVIEW_PENDING_BADGE
        : opts.omitEmoji
          ? level.name
          : `${level.emoji} ${level.name}`
      : "Incomplete: security data missing",
  );
  const evidencePrefix = thin.thin ? `${THIN_EVIDENCE_TAG} · ` : "";
  const evidenceRaw = `${evidencePrefix}${evidence.label} · ${evidence.scoredMetrics}/${evidence.totalMetrics} metrics · ${evidence.signalCount} cited ${evidence.signalCount === 1 ? "signal" : "signals"}`;
  const evidenceLine = escapeXml(truncateText(evidenceRaw, 52));

  const leftPanelSvg =
    level && r.score !== null
      ? `
    <text x="0" y="112" font-family="Inter,system-ui,sans-serif" font-size="136" font-weight="700" fill="${accent}">${String(r.score)}</text>
    <rect x="0" y="138" width="${pillWidth}" height="40" rx="20" fill="${pillColor}" />
    <text x="${pillWidth / 2}" y="164" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="18" font-weight="700" fill="#ffffff">${verdict}</text>
    <text x="0" y="214" font-family="Inter,system-ui,sans-serif" font-size="17" fill="${palette.muted}">${blurb}</text>
    ${
      isCurrentMethod
        ? `<text x="0" y="252" font-family="JetBrains Mono,ui-monospace,monospace" font-size="13" fill="${palette.muted}">0 = fresh · 100 = fully cooked</text>`
        : `<text x="0" y="248" font-family="JetBrains Mono,ui-monospace,monospace" font-size="13" fill="${palette.ember}">${escapeXml(truncateText(methodFooter, 36))} <tspan fill="${palette.muted}">· 0 = fresh, 100 = cooked</tspan></text>`
    }
  `
      : `
    <text x="0" y="78" font-family="Inter,system-ui,sans-serif" font-size="58" font-weight="700" fill="${palette.fg}">Incomplete</text>
    <rect x="0" y="108" width="336" height="40" rx="20" fill="${palette.muted}" />
    <text x="168" y="134" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="16" font-weight="700" fill="#ffffff">${verdict}</text>
    <text x="0" y="186" font-family="Inter,system-ui,sans-serif" font-size="17" fill="${palette.muted}">${blurb}</text>
    ${
      isCurrentMethod
        ? `<text x="0" y="252" font-family="JetBrains Mono,ui-monospace,monospace" font-size="13" fill="${palette.muted}">0 = fresh · 100 = fully cooked</text>`
        : `<text x="0" y="248" font-family="JetBrains Mono,ui-monospace,monospace" font-size="13" fill="${palette.ember}">${escapeXml(truncateText(methodFooter, 36))} <tspan fill="${palette.muted}">· 0 = fresh, 100 = cooked</tspan></text>`
    }
  `;

  const compact8 = r.metrics.length > 7;
  const compact = r.metrics.length > 6;
  const startY = compact8 ? 178 : compact ? 188 : 196;
  const stepY = compact8 ? 42 : compact ? 48 : 54;
  const barsSvg = r.metrics
    .map((m, idx) => {
      const y = startY + idx * stepY;
      const barWidth = 420;
      const fillWidth =
        !m.noData && m.score !== null ? Math.max(8, Math.round((m.score / 100) * barWidth)) : 0;
      const barColor = !m.noData && m.score !== null ? heatHex(m.score) : palette.muted;
      const label = escapeXml(METRIC_LABELS[m.key]);
      const weight = `${Number.isInteger(m.usedWeight) ? m.usedWeight : m.usedWeight.toFixed(1)}%`;
      const valueText =
        m.noData || m.score === null
          ? unscoredLabel(m)
          : String(m.score) + (metricEvidence(m) === "provisional" ? " · Limited" : "");
      return `
        <g transform="translate(650, ${y})">
          <text x="0" y="0" font-family="Inter,system-ui,sans-serif" font-size="17" font-weight="600" fill="${palette.fg}">${label}</text>
          <text x="420" y="0" text-anchor="end" font-family="JetBrains Mono,ui-monospace,monospace" font-size="15" font-weight="700" fill="${barColor}">${escapeXml(valueText)} <tspan font-weight="400" fill="${palette.muted}" font-size="13">(${escapeXml(weight)})</tspan></text>
          <rect x="0" y="12" width="${barWidth}" height="10" rx="5" fill="${palette.track}" />
          ${fillWidth > 0 ? `<rect x="0" y="12" width="${fillWidth}" height="10" rx="5" fill="${barColor}" />` : ""}
        </g>
      `;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${name} Boomer Index score card">
  <rect width="1200" height="630" fill="${palette.bg}" />
  <rect x="40" y="36" width="1120" height="558" rx="28" fill="${palette.card}" stroke="${palette.fg}" stroke-width="2.5" />

  <g transform="translate(88, 86)">
    <rect width="64" height="64" rx="16" fill="${palette.track}" stroke="${palette.border}" stroke-width="1.5" />
    <text x="32" y="42" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="30" font-weight="700" fill="${palette.fg}">${initial}</text>
    <text x="84" y="28" font-family="Inter,system-ui,sans-serif" font-size="34" font-weight="700" fill="${palette.fg}">${name}</text>
    <text x="84" y="56" font-family="JetBrains Mono,ui-monospace,monospace" font-size="18" fill="${palette.muted}">${domain} · ${industry}</text>
  </g>

  <g transform="translate(88, 200)">
    ${leftPanelSvg}
  </g>

  <line x1="600" y1="185" x2="600" y2="505" stroke="${palette.border}" stroke-width="1.5" />
  ${barsSvg}

  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="JetBrains Mono,ui-monospace,monospace" font-size="13" fill="${palette.muted}">${evidenceLine}</text>
  <text x="1112" y="562" text-anchor="end" font-family="JetBrains Mono,ui-monospace,monospace" font-size="13" fill="${palette.fg}">
    <tspan fill="${palette.ember}" font-weight="700">Boomer Index</tspan> · ${footerMethod} · ${escapeXml(researchedDate)} · boomerindex.com
  </text>
</svg>`;
}

export function buildScoreBadgeSvg(r: BoomerResult): string {
  const leftText = "Boomer Index";
  const scored = !r.incomplete && r.score !== null;
  const level = scored ? cookedLevel(r.score!) : null;
  const review = scored ? assessReviewPending(r) : { pending: false, reasons: [], details: [] };
  const thin = assessThinEvidence(r);
  const rightText =
    scored && level
      ? review.pending
        ? `${r.score}/100 · ${REVIEW_PENDING_BADGE}`
        : thin.thin
          ? `${r.score}/100 · ${level.name} · ${THIN_EVIDENCE_TAG}`
          : `${r.score}/100 · ${level.name}`
      : "Incomplete";
  const rightColor = scored ? (review.pending ? "#b45309" : heatHex(r.score!)) : "#6e6156";
  const leftWidth = 104;
  const rightWidth = Math.max(96, rightText.length * 7.2 + 20);
  const totalWidth = Math.round(leftWidth + rightWidth);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="24" viewBox="0 0 ${totalWidth} 24" role="img" aria-label="${escapeXml(leftText)}: ${escapeXml(rightText)}">
  <rect width="${leftWidth}" height="24" rx="4" fill="#231c16" />
  <rect x="${leftWidth - 4}" width="4" height="24" fill="#231c16" />
  <rect x="${leftWidth}" width="${Math.round(rightWidth)}" height="24" rx="4" fill="${rightColor}" />
  <rect x="${leftWidth}" width="4" height="24" fill="${rightColor}" />
  <text x="${leftWidth / 2}" y="16" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="11" font-weight="600" fill="#f8f4ec">${escapeXml(leftText)}</text>
  <text x="${leftWidth + rightWidth / 2}" y="16" text-anchor="middle" font-family="JetBrains Mono,ui-monospace,monospace" font-size="11" font-weight="700" fill="#ffffff">${escapeXml(rightText)}</text>
</svg>`;
}

export function buildUnscoredBadgeSvg(domain: string): string {
  const leftText = "Boomer Index";
  const clean = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  const rightText = clean ? `${clean} · Unscored` : "Unscored";
  const leftWidth = 104;
  const rightWidth = Math.max(96, rightText.length * 7.2 + 20);
  const totalWidth = Math.round(leftWidth + rightWidth);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="24" viewBox="0 0 ${totalWidth} 24" role="img" aria-label="${escapeXml(leftText)}: ${escapeXml(rightText)}">
  <rect width="${leftWidth}" height="24" rx="4" fill="#231c16" />
  <rect x="${leftWidth - 4}" width="4" height="24" fill="#231c16" />
  <rect x="${leftWidth}" width="${Math.round(rightWidth)}" height="24" rx="4" fill="#6e6156" />
  <rect x="${leftWidth}" width="4" height="24" fill="#6e6156" />
  <text x="${leftWidth / 2}" y="16" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="11" font-weight="600" fill="#f8f4ec">${escapeXml(leftText)}</text>
  <text x="${leftWidth + rightWidth / 2}" y="16" text-anchor="middle" font-family="JetBrains Mono,ui-monospace,monospace" font-size="11" font-weight="700" fill="#ffffff">${escapeXml(rightText)}</text>
</svg>`;
}

export function buildUnscoredCardSvg(
  domain: string,
  opts: { theme?: "light" | "dark" } = {},
): string {
  const dark = opts.theme === "dark";
  const palette = dark
    ? {
        bg: "#171411",
        card: "#211c18",
        fg: "#f6f1ea",
        muted: "#aba095",
        border: "#3b322b",
        ember: "#ea6d35",
      }
    : {
        bg: "#f8f4ec",
        card: "#fffcf7",
        fg: "#1d1712",
        muted: "#6e6156",
        border: "#dfd6ca",
        ember: "#ea580c",
      };
  const clean = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  const label = clean ? escapeXml(truncateText(clean, 34)) : "Boomer Index";
  const headline = clean ? "Unscored" : "Score any company at boomerindex.com";
  const headlineSize = clean ? 68 : 42;
  const subline = clean
    ? `Score any company at boomerindex.com — search ${label} live.`
    : "Public signals across security, hygiene, patching, shipping, reliability and API readiness.";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${label} Boomer Index score card">
  <rect width="1200" height="630" fill="${palette.bg}" />
  <rect x="40" y="36" width="1120" height="558" rx="28" fill="${palette.card}" stroke="${palette.fg}" stroke-width="2.5" />
  <text x="88" y="130" font-family="Inter,system-ui,sans-serif" font-size="38" font-weight="700" fill="${palette.fg}">${label}</text>
  <text x="88" y="168" font-family="JetBrains Mono,ui-monospace,monospace" font-size="18" fill="${palette.muted}">Public-signal software risk scorecard</text>
  <text x="88" y="314" font-family="Inter,system-ui,sans-serif" font-size="${headlineSize}" font-weight="700" fill="${palette.fg}">${headline}</text>
  <text x="88" y="368" font-family="Inter,system-ui,sans-serif" font-size="22" fill="${palette.muted}">${subline}</text>
  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="JetBrains Mono,ui-monospace,monospace" font-size="15" fill="${palette.muted}">Public signals only · DMARC/SPF/CAA · CISA KEV · SEC 8-K · HIBP</text>
  <text x="1112" y="562" text-anchor="end" font-family="JetBrains Mono,ui-monospace,monospace" font-size="15" fill="${palette.fg}">
    <tspan fill="${palette.ember}" font-weight="700">Boomer Index</tspan> · boomerindex.com
  </text>
</svg>`;
}

export function buildSharePostText(r: BoomerResult): string {
  const path = companyPagePath(r.company.domain);
  if (!r.incomplete && r.score !== null) {
    const review = assessReviewPending(r);
    const thin = assessThinEvidence(r);
    const tags = [
      review.pending ? REVIEW_PENDING_BADGE : null,
      thin.thin ? `${THIN_EVIDENCE_TAG}: ${thin.scoredMetrics}/${thin.totalMetrics} metrics` : null,
    ].filter((tag): tag is string => tag !== null);
    const note = tags.length ? ` (${tags.join(" · ")})` : "";
    return `${r.company.name} scores ${r.score}/100${note} on the Boomer Index, from public signals with sources. Score yours: boomerindex.com${path}`;
  }
  return `${r.company.name} on the Boomer Index: incomplete (security data missing). Public signals with sources: boomerindex.com${path}`;
}

export function buildXShareIntentUrl(r: BoomerResult): string {
  return `https://x.com/intent/tweet?text=${encodeURIComponent(buildSharePostText(r))}`;
}

export function buildMarkdownSummary(r: BoomerResult, origin = "https://boomerindex.com"): string {
  const scored = !r.incomplete && r.score !== null;
  const level = scored ? cookedLevel(r.score!) : null;
  const review = scored ? assessReviewPending(r) : { pending: false, reasons: [], details: [] };
  const thin = assessThinEvidence(r);
  const verdict =
    scored && level
      ? review.pending
        ? REVIEW_PENDING_BADGE
        : `${level.emoji} ${level.name}`
      : null;
  const headline =
    scored && verdict
      ? `**${r.company.name}** (\`${r.company.domain}\`): **${r.score}/100** (${verdict})`
      : `**${r.company.name}** (\`${r.company.domain}\`): Incomplete`;

  const lines = r.metrics.map((m) => {
    const label = METRIC_LABELS[m.key];
    const score =
      m.noData || m.score === null
        ? unscoredLabel(m)
        : `${m.score}/100${metricEvidence(m) === "provisional" ? " · Limited sample" : ""}`;
    const weight = `${Number.isInteger(m.usedWeight) ? m.usedWeight : m.usedWeight.toFixed(1)}%`;
    return `- ${label} (${weight}): ${score}`;
  });

  const notices: string[] = [];
  if (review.pending) {
    notices.push(
      `> **${REVIEW_PENDING_BADGE}:** ${REVIEW_PENDING_LINE}${review.reasons.length ? ` (${review.reasons.join("; ")})` : ""}`,
    );
  }
  if (thin.thin && thin.message) {
    notices.push(`> **${THIN_EVIDENCE_TAG}:** ${thin.message}`);
  }

  const evidence = assessEvidence(r);
  const evidenceRow = `Evidence: **${evidence.label}** (${evidence.scoredMetrics}/${evidence.totalMetrics} pillars, ${evidence.signalCount} cited ${evidence.signalCount === 1 ? "signal" : "signals"}${evidence.officialSources.length ? ` via ${evidence.officialSources.join(", ")}` : ""})`;
  const cleanOrigin = origin.replace(/\/+$/, "");
  const link = `${cleanOrigin}${companyPagePath(r.company.domain)}`;
  return [
    headline,
    ...notices,
    ...lines,
    evidenceRow,
    `Source report (public signals only, researched ${displayDate(r.researchedAt)}): ${link}`,
  ].join("\n");
}

export function buildStackScoreCardSvg(
  audit: StackAuditResult,
  opts: { theme?: "light" | "dark" } = {},
): string {
  const dark = opts.theme === "dark";
  const palette = dark
    ? {
        bg: "#171411",
        card: "#211c18",
        fg: "#f6f1ea",
        muted: "#aba095",
        border: "#3b322b",
        track: "#302822",
        ember: "#ea6d35",
      }
    : {
        bg: "#f8f4ec",
        card: "#fffcf7",
        fg: "#1d1712",
        muted: "#6e6156",
        border: "#dfd6ca",
        track: "#ede6da",
        ember: "#ea580c",
      };

  const statusColor = audit.overallPass ? "#16a34a" : "#dc2626";
  const statusLabel = audit.overallPass ? "POLICY PASS" : "POLICY FAIL";
  const stackScoreDisplay = audit.stackScore !== null ? String(audit.stackScore) : "—";
  const scoreColor = audit.stackScore !== null ? heatHex(audit.stackScore) : palette.muted;
  const generatedDay = escapeXml(displayDate(audit.generatedAt));

  const vendorBars = audit.vendors
    .slice(0, 6)
    .map((v, idx) => {
      const y = 188 + idx * 54;
      const barWidth = 420;
      const fillWidth = v.score !== null ? Math.max(8, Math.round((v.score / 100) * barWidth)) : 0;
      const barColor = v.score !== null ? heatHex(v.score) : palette.muted;
      const name = escapeXml(truncateText(v.companyName || v.domain, 22));
      const scoreText = v.score !== null ? `${v.score}/100` : "Unscored";
      const badgeText = v.pass ? "PASS" : "FAIL";
      const badgeColor = v.pass ? "#16a34a" : "#dc2626";
      return `
        <g transform="translate(650, ${y})">
          <text x="0" y="0" font-family="Inter,system-ui,sans-serif" font-size="16" font-weight="600" fill="${palette.fg}">${name}</text>
          <text x="420" y="0" text-anchor="end" font-family="JetBrains Mono,ui-monospace,monospace" font-size="14" font-weight="700" fill="${barColor}">${escapeXml(scoreText)} <tspan fill="${badgeColor}">· ${badgeText}</tspan></text>
          <rect x="0" y="12" width="${barWidth}" height="10" rx="5" fill="${palette.track}" />
          ${fillWidth > 0 ? `<rect x="0" y="12" width="${fillWidth}" height="10" rx="5" fill="${barColor}" />` : ""}
        </g>
      `;
    })
    .join("");

  const topShared = audit.sharedSubprocessors[0];
  const sharedSummaryRaw = topShared
    ? `Top shared sub-processor: ${topShared.name} (${topShared.count}/${audit.requestedCount} vendors · ${topShared.sharePct}%)`
    : `${audit.passCount}/${audit.requestedCount} passed · ${audit.breachedCount} breached`;
  const sharedSummary = escapeXml(truncateText(sharedSummaryRaw, 58));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="Boomer Index Stack Audit Card">
  <rect width="1200" height="630" fill="${palette.bg}" />
  <rect x="40" y="36" width="1120" height="558" rx="28" fill="${palette.card}" stroke="${palette.fg}" stroke-width="2.5" />

  <g transform="translate(88, 86)">
    <text x="0" y="28" font-family="Space Grotesk,Inter,system-ui,sans-serif" font-size="34" font-weight="700" fill="${palette.fg}">Vendor Stack Risk Audit</text>
    <text x="0" y="56" font-family="JetBrains Mono,ui-monospace,monospace" font-size="17" fill="${palette.muted}">${audit.requestedCount} vendors · maxScore &lt;= ${audit.policy.maxScore} · blockBreached=${audit.policy.blockBreached}</text>
  </g>

  <g transform="translate(88, 200)">
    <text x="0" y="108" font-family="Space Grotesk,Inter,system-ui,sans-serif" font-size="128" font-weight="700" fill="${scoreColor}">${escapeXml(stackScoreDisplay)}</text>
    <rect x="0" y="138" width="216" height="40" rx="20" fill="${statusColor}" />
    <text x="108" y="164" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="17" font-weight="700" fill="#ffffff">${statusLabel}</text>
    <text x="0" y="216" font-family="Inter,system-ui,sans-serif" font-size="17" fill="${palette.muted}">Worst: ${escapeXml(audit.worstDomain ? `${audit.worstDomain} (${audit.worstScore ?? "n/a"})` : "n/a")} · Breached: ${audit.breachedCount}</text>
    <text x="0" y="252" font-family="JetBrains Mono,ui-monospace,monospace" font-size="14" fill="${palette.muted}">0 = fresh · 100 = fully cooked</text>
  </g>

  <line x1="600" y1="185" x2="600" y2="505" stroke="${palette.border}" stroke-width="1.5" />
  ${vendorBars}

  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="JetBrains Mono,ui-monospace,monospace" font-size="14" fill="${palette.muted}">${sharedSummary}</text>
  <text x="1112" y="562" text-anchor="end" font-family="JetBrains Mono,ui-monospace,monospace" font-size="14" fill="${palette.fg}">
    <tspan fill="${palette.ember}" font-weight="700">Boomer Index</tspan> · ${generatedDay} · boomerindex.com
  </text>
</svg>`;
}

const COMPARE_METRIC_KEYS: readonly MetricKey[] = [
  "security",
  "rateOfChange",
  "hygiene",
  "vulnerabilities",
  "deployment",
  "reliability",
  "agentic",
  "toolTiers",
];

export function buildCompareCardSvg(
  primary: BoomerResult,
  secondary: BoomerResult,
  opts: { theme?: "light" | "dark" } = {},
): string {
  const dark = opts.theme === "dark";
  const palette = dark
    ? {
        bg: "#171411",
        card: "#211c18",
        panel: "#27211c",
        fg: "#f6f1ea",
        muted: "#aba095",
        border: "#3b322b",
        track: "#302822",
        ember: "#ea6d35",
      }
    : {
        bg: "#f8f4ec",
        card: "#fffcf7",
        panel: "#f4ede2",
        fg: "#1d1712",
        muted: "#6e6156",
        border: "#dfd6ca",
        track: "#e8dfd2",
        ember: "#ea580c",
      };

  const levelA = !primary.incomplete && primary.score !== null ? cookedLevel(primary.score) : null;
  const levelB =
    !secondary.incomplete && secondary.score !== null ? cookedLevel(secondary.score) : null;
  const reviewA = levelA
    ? assessReviewPending(primary)
    : { pending: false, reasons: [], details: [] };
  const reviewB = levelB
    ? assessReviewPending(secondary)
    : { pending: false, reasons: [], details: [] };
  const accentA =
    !primary.incomplete && primary.score !== null ? heatHex(primary.score) : palette.muted;
  const accentB =
    !secondary.incomplete && secondary.score !== null ? heatHex(secondary.score) : palette.muted;

  const nameA = escapeXml(truncateText(primary.company.name, 20));
  const nameB = escapeXml(truncateText(secondary.company.name, 20));
  const domainA = escapeXml(truncateText(primary.company.domain, 28));
  const domainB = escapeXml(truncateText(secondary.company.domain, 28));
  const scoreA = levelA && primary.score !== null ? String(primary.score) : "—";
  const scoreB = levelB && secondary.score !== null ? String(secondary.score) : "—";
  const verdictA = escapeXml(
    levelA
      ? reviewA.pending
        ? REVIEW_PENDING_BADGE
        : `${levelA.emoji} ${levelA.name}`
      : "Incomplete",
  );
  const verdictB = escapeXml(
    levelB
      ? reviewB.pending
        ? REVIEW_PENDING_BADGE
        : `${levelB.emoji} ${levelB.name}`
      : "Incomplete",
  );
  const verdictColorA = reviewA.pending ? "#b45309" : accentA;
  const verdictColorB = reviewB.pending ? "#b45309" : accentB;
  const deltaText = escapeXml(truncateText(compareDeltaHeadline(primary, secondary), 78));
  const methodLabel = truncateText(
    primary.methodVersion ?? secondary.methodVersion ?? CURRENT_METHOD_VERSION,
    24,
  );

  const cellsSvg = COMPARE_METRIC_KEYS.map((key, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = col === 0 ? 88 : 624;
    const y = 244 + row * 70;
    const mA = primary.metrics.find((m) => m.key === key);
    const mB = secondary.metrics.find((m) => m.key === key);
    const valA = mA && !mA.noData && mA.score !== null ? mA.score : null;
    const valB = mB && !mB.noData && mB.score !== null ? mB.score : null;
    const barW = 488;
    const fillA = valA !== null ? Math.max(8, Math.round((valA / 100) * barW)) : 0;
    const fillB = valB !== null ? Math.max(8, Math.round((valB / 100) * barW)) : 0;
    const colorA = valA !== null ? heatHex(valA) : palette.muted;
    const colorB = valB !== null ? heatHex(valB) : palette.muted;
    const label = escapeXml(METRIC_LABELS[key]);
    const txtA =
      valA !== null
        ? String(valA) + (mA && metricEvidence(mA) === "provisional" ? " · Limited" : "")
        : unscoredLabel(mA);
    const txtB =
      valB !== null
        ? String(valB) + (mB && metricEvidence(mB) === "provisional" ? " · Limited" : "")
        : unscoredLabel(mB);

    return `
      <g transform="translate(${x}, ${y})">
        <text x="0" y="0" font-family="Inter,system-ui,sans-serif" font-size="16" font-weight="700" fill="${palette.fg}">${label}</text>
        <text x="${barW}" y="0" text-anchor="end" font-family="JetBrains Mono,ui-monospace,monospace" font-size="14" font-weight="700" fill="${colorA}">${escapeXml(txtA)} <tspan fill="${palette.muted}" font-weight="400">vs</tspan> <tspan fill="${colorB}">${escapeXml(txtB)}</tspan></text>
        <rect x="0" y="12" width="${barW}" height="8" rx="4" fill="${palette.track}" />
        ${fillA > 0 ? `<rect x="0" y="12" width="${fillA}" height="8" rx="4" fill="${colorA}" />` : ""}
        <rect x="0" y="26" width="${barW}" height="8" rx="4" fill="${palette.track}" />
        ${fillB > 0 ? `<rect x="0" y="26" width="${fillB}" height="8" rx="4" fill="${colorB}" />` : ""}
      </g>
    `;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${nameA} vs ${nameB} Boomer Index Comparison">
  <rect width="1200" height="630" fill="${palette.bg}" />
  <rect x="40" y="36" width="1120" height="558" rx="28" fill="${palette.card}" stroke="${palette.fg}" stroke-width="2.5" />

  <g transform="translate(88, 76)">
    <text x="0" y="36" font-family="Space Grotesk,Inter,system-ui,sans-serif" font-size="34" font-weight="700" fill="${palette.fg}">${nameA}</text>
    <text x="0" y="64" font-family="JetBrains Mono,ui-monospace,monospace" font-size="16" fill="${palette.muted}">${domainA}</text>
    <text x="430" y="54" text-anchor="end" font-family="Space Grotesk,Inter,system-ui,sans-serif" font-size="64" font-weight="700" fill="${accentA}">${scoreA}</text>
    <text x="0" y="92" font-family="Inter,system-ui,sans-serif" font-size="15" font-weight="700" fill="${verdictColorA}">${verdictA}</text>
  </g>

  <g transform="translate(566, 94)">
    <rect width="68" height="40" rx="20" fill="${palette.panel}" stroke="${palette.border}" stroke-width="1.5" />
    <text x="34" y="26" text-anchor="middle" font-family="JetBrains Mono,ui-monospace,monospace" font-size="16" font-weight="700" fill="${palette.ember}">VS</text>
  </g>

  <g transform="translate(682, 76)">
    <text x="0" y="54" font-family="Space Grotesk,Inter,system-ui,sans-serif" font-size="64" font-weight="700" fill="${accentB}">${scoreB}</text>
    <text x="430" y="36" text-anchor="end" font-family="Space Grotesk,Inter,system-ui,sans-serif" font-size="34" font-weight="700" fill="${palette.fg}">${nameB}</text>
    <text x="430" y="64" text-anchor="end" font-family="JetBrains Mono,ui-monospace,monospace" font-size="16" fill="${palette.muted}">${domainB}</text>
    <text x="430" y="92" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="15" font-weight="700" fill="${verdictColorB}">${verdictB}</text>
  </g>

  <rect x="88" y="182" width="1024" height="36" rx="10" fill="${palette.panel}" />
  <text x="600" y="205" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="16" font-weight="600" fill="${palette.fg}">${deltaText}</text>

  ${cellsSvg}

  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="JetBrains Mono,ui-monospace,monospace" font-size="14" fill="${palette.muted}">${escapeXml(displayDate(primary.researchedAt))} vs ${escapeXml(displayDate(secondary.researchedAt))} · 0 = fresh, 100 = cooked</text>
  <text x="1112" y="562" text-anchor="end" font-family="JetBrains Mono,ui-monospace,monospace" font-size="14" fill="${palette.fg}">
    <tspan fill="${palette.ember}" font-weight="700">Boomer Index</tspan> · ${escapeXml(methodLabel)} · boomerindex.com
  </text>
</svg>`;
}

export function buildUnscoredCompareCardSvg(
  domainA: string,
  domainB: string,
  opts: { theme?: "light" | "dark" } = {},
): string {
  const dark = opts.theme === "dark";
  const palette = dark
    ? {
        bg: "#171411",
        card: "#211c18",
        fg: "#f6f1ea",
        muted: "#aba095",
        border: "#3b322b",
        ember: "#ea6d35",
      }
    : {
        bg: "#f8f4ec",
        card: "#fffcf7",
        fg: "#1d1712",
        muted: "#6e6156",
        border: "#dfd6ca",
        ember: "#ea580c",
      };
  const cleanA =
    domainA
      .trim()
      .toLowerCase()
      .replace(/^www\./, "") || "company-a";
  const cleanB =
    domainB
      .trim()
      .toLowerCase()
      .replace(/^www\./, "") || "company-b";
  const headline = escapeXml(truncateText(`${cleanA} vs ${cleanB}`, 38));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${headline} Boomer Index Comparison">
  <rect width="1200" height="630" fill="${palette.bg}" />
  <rect x="40" y="36" width="1120" height="558" rx="28" fill="${palette.card}" stroke="${palette.fg}" stroke-width="2.5" />
  <text x="88" y="130" font-family="Space Grotesk,Inter,system-ui,sans-serif" font-size="40" font-weight="700" fill="${palette.fg}">${headline}</text>
  <text x="88" y="168" font-family="JetBrains Mono,ui-monospace,monospace" font-size="18" fill="${palette.muted}">Head-to-head public-signal software risk comparison</text>
  <text x="88" y="310" font-family="Space Grotesk,Inter,system-ui,sans-serif" font-size="60" font-weight="700" fill="${palette.muted}">Awaiting cached scores</text>
  <text x="88" y="362" font-family="Inter,system-ui,sans-serif" font-size="22" fill="${palette.muted}">Compare Security posture, DMARC/SPF hygiene, CVE fix speed &amp; MCP readiness at boomerindex.com/compare.</text>
  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="JetBrains Mono,ui-monospace,monospace" font-size="15" fill="${palette.muted}">Public signals only · DMARC/SPF/CAA · CISA KEV · SEC 8-K · HIBP</text>
  <text x="1112" y="562" text-anchor="end" font-family="JetBrains Mono,ui-monospace,monospace" font-size="15" fill="${palette.fg}">
    <tspan fill="${palette.ember}" font-weight="700">Boomer Index</tspan> · boomerindex.com
  </text>
</svg>`;
}
