import { cardLogoSvg, type CardLogos } from "./card-logos";
import { displayScore, reportWarning, isPercentile } from "./score-display";
// Pure share-card SVG, shields-style SVG badge, and Markdown generator. No network, no I/O.
import { metricEvidence, unscoredLabel } from "./metric-evidence";
import { companyPagePath } from "./company-seo";
import { compareDeltaHeadline } from "./compare-seo";
import { displayDate } from "./display-date";
import { CURRENT_METHOD_VERSION } from "./history";
import {
  BRAND_QUESTION,
  COOKED_EXPLAINER,
  COOKED_LEVELS,
  cookedLevel,
  cookedPercent,
  type CookedLevel,
  type CookedLevelId,
} from "./levels";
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
  aiNative: "AI-native work",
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

/** Embedded level pictures (data URIs). Cards still work without them. */
export type CardArt = Partial<Record<CookedLevelId, string>>;
type CardOptions = {
  theme?: "light" | "dark";
  art?: CardArt | undefined;
  logos?: CardLogos | undefined;
};

function artImage(
  art: CardArt | undefined,
  level: CookedLevel,
  x: number,
  y: number,
  size: number,
) {
  const href = art?.[level.id];
  if (!href?.startsWith("data:image/png;base64,")) return "";
  return `<image x="${x}" y="${y}" width="${size}" height="${size}" href="${href}" />`;
}

/** The cooked scale: five level colours, a marker, and words at both ends. */
function scaleSvg(
  x: number,
  y: number,
  width: number,
  score: number | null,
  fg: string,
  muted: string,
) {
  const gap = 5;
  const w = (width - gap * 4) / 5;
  const segments = COOKED_LEVELS.map((l, i) => {
    const here = score !== null && cookedLevel(score).id === l.id;
    return `<rect x="${(i * (w + gap)).toFixed(1)}" y="0" width="${w.toFixed(1)}" height="12" rx="6" fill="${heatHex((l.min + l.max) / 2)}"${here || score === null ? "" : ' fill-opacity="0.4"'}${here ? ` stroke="${fg}" stroke-width="2.5"` : ""} />`;
  }).join("");
  return `<g transform="translate(${x}, ${y})">${segments}
    <text x="0" y="36" font-family="Inter,system-ui,sans-serif" font-size="16" fill="${muted}">0% Fresh</text>
    <text x="${width}" y="36" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="16" fill="${muted}">100% Fully cooked</text>
  </g>`;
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

export function buildScoreCardSvg(r: BoomerResult, opts: CardOptions = {}): string {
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
  const warning = reportWarning(r, review.pending);
  const ranked = isPercentile(r);
  const accent = level && r.score !== null ? heatHex(r.score) : palette.muted;
  const pillColor = review.pending ? "#b45309" : accent;
  const pillWidth = review.pending ? 284 : 276;
  const evidence = assessEvidence(r);
  const researchedDate = displayDate(r.researchedAt);
  const isCurrentMethod = r.methodVersion === CURRENT_METHOD_VERSION;
  const methodFooter = isCurrentMethod
    ? CURRENT_METHOD_VERSION
    : r.methodVersion
      ? `scored under ${r.methodVersion}`
      : "scored under legacy method";
  const footerMethod = escapeXml(truncateText(r.methodVersion ?? "legacy", 34));
  const name = escapeXml(truncateText(r.company.name, 30));
  const domain = escapeXml(truncateText(r.company.domain, 42));
  const industry = escapeXml(truncateText(r.industry ?? "Uncategorized", 28));
  const initial = escapeXml(Array.from(r.company.name.trim())[0]?.toUpperCase() || "?");
  const mark = cardLogoSvg(opts.logos, r.company.domain, 0, 0, 64);
  const blurb = escapeXml(
    truncateText(
      review.pending
        ? REVIEW_PENDING_LINE
        : warning
          ? "See the evidence and review status in the full report."
          : level
            ? level.blurb
            : "Public security data unavailable for an overall score.",
      56,
    ),
  );
  const verdict = escapeXml(
    level
      ? warning
        ? warning
        : `${level.name} · ${level.state}`
      : "Incomplete: security data missing",
  );
  const evidencePrefix = thin.thin ? `${THIN_EVIDENCE_TAG} · ` : "";
  const evidenceRaw = `${evidencePrefix}${evidence.label} · ${evidence.scoredMetrics}/${evidence.totalMetrics} metrics · ${evidence.signalCount} cited ${evidence.signalCount === 1 ? "signal" : "signals"}`;
  const evidenceLine = escapeXml(truncateText(evidenceRaw, 52));

  const explainer = escapeXml(
    ranked ? COOKED_EXPLAINER : "Raw points are separate from percentiles.",
  );
  const methodLine = isCurrentMethod ? "" : escapeXml(truncateText(methodFooter, 44));
  const leftPanelSvg =
    level && r.score !== null
      ? `
    <text x="-6" y="106" font-family="Inter,system-ui,sans-serif" font-size="${r.score === 100 ? 104 : 124}" font-weight="700" letter-spacing="-4" fill="${accent}">${r.score}${ranked ? "%" : ""}</text>
    <text x="0" y="150" font-family="Inter,system-ui,sans-serif" font-size="40" font-weight="700" fill="${palette.fg}">${ranked ? "cooked" : "raw points"}</text>
    ${warning ? "" : artImage(opts.art, level, 284, -34, 216)}
    <rect x="0" y="174" width="${pillWidth}" height="42" rx="21" fill="${pillColor}" />
    <text x="${pillWidth / 2}" y="201" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="19" font-weight="700" fill="#ffffff">${verdict}</text>
    <text x="0" y="244" font-family="Inter,system-ui,sans-serif" font-size="15.5" fill="${palette.muted}">${review.pending ? blurb : explainer}</text>
    ${scaleSvg(0, 262, 480, warning ? null : r.score, palette.fg, palette.muted)}`
      : `
    <text x="0" y="62" font-family="Inter,system-ui,sans-serif" font-size="58" font-weight="700" fill="${palette.fg}">No score yet</text>
    <rect x="0" y="92" width="336" height="40" rx="20" fill="${palette.muted}" />
    <text x="168" y="118" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="16" font-weight="700" fill="#ffffff">${verdict}</text>
    <text x="0" y="170" font-family="Inter,system-ui,sans-serif" font-size="17" fill="${palette.muted}">${blurb}</text>
    <text x="0" y="244" font-family="Inter,system-ui,sans-serif" font-size="15.5" fill="${palette.muted}">${explainer}</text>
    ${scaleSvg(0, 262, 480, null, palette.fg, palette.muted)}`;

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
          : `${Number(m.score.toFixed(1))}%` +
            (metricEvidence(m) === "provisional" ? " · Limited" : "");
      return `
        <g transform="translate(650, ${y})">
          <text x="0" y="0" font-family="Inter,system-ui,sans-serif" font-size="17" font-weight="600" fill="${palette.fg}">${label}</text>
          <text x="420" y="0" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="15" font-weight="700" fill="${barColor}">${escapeXml(valueText)} <tspan font-weight="400" fill="${palette.muted}" font-size="13">(${escapeXml(weight)} weight)</tspan></text>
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
    ${mark || `<text x="32" y="42" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="30" font-weight="700" fill="${palette.fg}">${initial}</text>`}
    <text x="84" y="28" font-family="Inter,system-ui,sans-serif" font-size="34" font-weight="700" fill="${palette.fg}">${name}</text>
    <text x="84" y="56" font-family="Inter,system-ui,sans-serif" font-size="18" fill="${palette.muted}">${domain} · ${industry}</text>
  </g>

  <g transform="translate(88, 200)">
    ${leftPanelSvg}
  </g>

  <line x1="610" y1="185" x2="610" y2="505" stroke="${palette.border}" stroke-width="1.5" />
  ${barsSvg}

  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="Inter,system-ui,sans-serif" font-size="13" fill="${palette.muted}">${evidenceLine}</text>
  <text x="1112" y="562" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="13" fill="${palette.fg}">
    <tspan fill="${palette.ember}" font-weight="700">Boomer Index</tspan> · ${methodLine || footerMethod} · ${escapeXml(researchedDate)}
  </text>
</svg>`;
}

export function buildScoreBadgeSvg(r: BoomerResult, logos?: CardLogos): string {
  const mark = cardLogoSvg(logos, r.company.domain, 4, 3, 18);
  const leftText = "boomer index";
  const scored = !r.incomplete && r.score !== null;
  const level = scored ? cookedLevel(r.score!) : null;
  const review = scored ? assessReviewPending(r) : { pending: false, reasons: [], details: [] };
  const thin = assessThinEvidence(r);
  const warning = reportWarning(r, review.pending);
  const rightText =
    scored && level
      ? [displayScore(r), warning ?? level.name, ...(thin.thin ? [THIN_EVIDENCE_TAG] : [])].join(
          " · ",
        )
      : "Incomplete";
  const rightColor = scored ? (review.pending ? "#b45309" : heatHex(r.score!)) : "#6e6156";
  const leftWidth = mark ? 122 : 104;
  const rightWidth = Math.max(96, rightText.length * 7.2 + 20);
  const totalWidth = Math.round(leftWidth + rightWidth);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="24" viewBox="0 0 ${totalWidth} 24" role="img" aria-label="${escapeXml(leftText)}: ${escapeXml(rightText)}">
  <rect width="${leftWidth}" height="24" rx="4" fill="#231c16" />
  <rect x="${leftWidth - 4}" width="4" height="24" fill="#231c16" />
  <rect x="${leftWidth}" width="${Math.round(rightWidth)}" height="24" rx="4" fill="${rightColor}" />
  <rect x="${leftWidth}" width="4" height="24" fill="${rightColor}" />
  ${mark}
  <text x="${mark ? 70 : leftWidth / 2}" y="16" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="11" font-weight="600" fill="#f8f4ec">${escapeXml(leftText)}</text>
  <text x="${leftWidth + rightWidth / 2}" y="16" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="11" font-weight="700" fill="#ffffff">${escapeXml(rightText)}</text>
</svg>`;
}

export function buildUnscoredBadgeSvg(domain: string, logos?: CardLogos): string {
  const mark = cardLogoSvg(logos, domain, 4, 3, 18);
  const leftText = "boomer index";
  const clean = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  const rightText = clean ? `${clean} · No score yet` : "No score yet";
  const leftWidth = mark ? 122 : 104;
  const rightWidth = Math.max(96, rightText.length * 7.2 + 20);
  const totalWidth = Math.round(leftWidth + rightWidth);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="24" viewBox="0 0 ${totalWidth} 24" role="img" aria-label="${escapeXml(leftText)}: ${escapeXml(rightText)}">
  <rect width="${leftWidth}" height="24" rx="4" fill="#231c16" />
  <rect x="${leftWidth - 4}" width="4" height="24" fill="#231c16" />
  <rect x="${leftWidth}" width="${Math.round(rightWidth)}" height="24" rx="4" fill="#6e6156" />
  <rect x="${leftWidth}" width="4" height="24" fill="#6e6156" />
  ${mark}
  <text x="${mark ? 70 : leftWidth / 2}" y="16" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="11" font-weight="600" fill="#f8f4ec">${escapeXml(leftText)}</text>
  <text x="${leftWidth + rightWidth / 2}" y="16" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="11" font-weight="700" fill="#ffffff">${escapeXml(rightText)}</text>
</svg>`;
}

export function buildUnscoredCardSvg(domain: string, opts: CardOptions = {}): string {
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
  const mark = cardLogoSvg(opts.logos, clean, 88, 83, 56);
  const headline = clean ? "No score yet" : BRAND_QUESTION;
  const headlineSize = clean ? 68 : 60;
  const subline = clean
    ? `Look up ${label} at boomerindex.com.`
    : "Look up any company at boomerindex.com.";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${label} Boomer Index score card">
  <rect width="1200" height="630" fill="${palette.bg}" />
  <rect x="40" y="36" width="1120" height="558" rx="28" fill="${palette.card}" stroke="${palette.fg}" stroke-width="2.5" />
  ${mark}
  <text x="${mark ? 156 : 88}" y="130" font-family="Inter,system-ui,sans-serif" font-size="38" font-weight="700" fill="${palette.fg}">${label}</text>
  <text x="88" y="168" font-family="Inter,system-ui,sans-serif" font-size="18" fill="${palette.muted}">How well a company&apos;s tech is keeping up, from public facts</text>
  <text x="88" y="262" font-family="Inter,system-ui,sans-serif" font-size="${headlineSize}" font-weight="700" fill="${palette.fg}">${headline}</text>
  <text x="88" y="306" font-family="Inter,system-ui,sans-serif" font-size="22" fill="${palette.muted}">${subline}</text>
  ${COOKED_LEVELS.map((l, k) => artImage(opts.art, l, 88 + k * 227, 326, 116)).join("")}
  <text x="88" y="478" font-family="Inter,system-ui,sans-serif" font-size="19" fill="${palette.fg}">${escapeXml(COOKED_EXPLAINER)}</text>
  <text x="1112" y="478" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="17" fill="${palette.muted}">0% Fresh to 100% Fully cooked</text>
  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="Inter,system-ui,sans-serif" font-size="15" fill="${palette.muted}">Public facts only, with links</text>
  <text x="1112" y="562" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="15" fill="${palette.fg}">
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
      reportWarning(r, review.pending),
      thin.thin ? `${THIN_EVIDENCE_TAG}: ${thin.scoredMetrics}/${thin.totalMetrics} metrics` : null,
    ].filter((tag): tag is string => tag !== null);
    const note = tags.length ? ` (${tags.join(" · ")})` : "";
    const level = reportWarning(r, review.pending) ? "" : ` Level: ${cookedLevel(r.score).name}.`;
    return `${r.company.name}'s tech is ${displayScore(r)}${note} on the Boomer Index.${level} ${isPercentile(r) ? "0% is best." : "Lower is better."} Public facts, with sources: boomerindex.com${path}`;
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
      ? (reportWarning(r, review.pending) ??
        `${level.emoji} ${level.name}, ${level.state.toLowerCase()}`)
      : null;
  const headline =
    scored && verdict
      ? `**${r.company.name}** (\`${r.company.domain}\`): **${displayScore(r)}** (${verdict})`
      : `**${r.company.name}** (\`${r.company.domain}\`): Incomplete`;

  const lines = r.metrics.map((m) => {
    const label = METRIC_LABELS[m.key];
    const score =
      m.noData || m.score === null
        ? unscoredLabel(m)
        : `${Number(m.score.toFixed(1))}%${metricEvidence(m) === "provisional" ? " · Limited sample" : ""}`;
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

export function buildStackScoreCardSvg(audit: StackAuditResult, opts: CardOptions = {}): string {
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
  const stackScoreDisplay = audit.stackScore !== null ? `${audit.stackScore}%` : "—";
  const scoreColor = audit.stackScore !== null ? heatHex(audit.stackScore) : palette.muted;
  const generatedDay = escapeXml(displayDate(audit.generatedAt));

  const vendorBars = audit.vendors
    .slice(0, 6)
    .map((v, idx) => {
      const y = 188 + idx * 54;
      const barWidth = 420;
      const fillWidth = v.score !== null ? Math.max(8, Math.round((v.score / 100) * barWidth)) : 0;
      const barColor = v.score !== null ? heatHex(v.score) : palette.muted;
      const mark = cardLogoSvg(
        opts.logos,
        v.scored ? (v.canonicalDomain ?? v.domain) : v.domain,
        0,
        -18,
        24,
      );
      const name = escapeXml(truncateText(v.companyName || v.domain, mark ? 20 : 22));
      const scoreText =
        v.score !== null
          ? v.scored && v.scoreBasis === "percentile"
            ? v.score + "%"
            : v.score + " raw"
          : "No score yet";
      const badgeText = v.pass ? "PASS" : "FAIL";
      const badgeColor = v.pass ? "#16a34a" : "#dc2626";
      return `
        <g transform="translate(650, ${y})">
          ${mark}
          <text x="${mark ? 30 : 0}" y="0" font-family="Inter,system-ui,sans-serif" font-size="16" font-weight="600" fill="${palette.fg}">${name}</text>
          <text x="420" y="0" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="14" font-weight="700" fill="${barColor}">${escapeXml(scoreText)} <tspan fill="${badgeColor}">· ${badgeText}</tspan></text>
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
    <text x="0" y="28" font-family="Inter,system-ui,sans-serif" font-size="34" font-weight="700" fill="${palette.fg}">Vendor Stack Risk Audit</text>
    <text x="0" y="56" font-family="Inter,system-ui,sans-serif" font-size="17" fill="${palette.muted}">${audit.requestedCount} vendors · maxScore &lt;= ${audit.policy.maxScore} · blockBreached=${audit.policy.blockBreached}</text>
  </g>

  <g transform="translate(88, 200)">
    <text x="0" y="108" font-family="Inter,system-ui,sans-serif" font-size="128" font-weight="700" fill="${scoreColor}">${escapeXml(stackScoreDisplay)}</text>
    <rect x="0" y="138" width="216" height="40" rx="20" fill="${statusColor}" />
    <text x="108" y="164" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="17" font-weight="700" fill="#ffffff">${statusLabel}</text>
    <text x="0" y="216" font-family="Inter,system-ui,sans-serif" font-size="17" fill="${palette.muted}">Worst: ${escapeXml(audit.worstDomain ? `${audit.worstDomain} (${audit.worstScore ?? "n/a"})` : "n/a")} · Breached: ${audit.breachedCount}</text>
    <text x="0" y="252" font-family="Inter,system-ui,sans-serif" font-size="14" fill="${palette.muted}">0% Fresh · 100% Fully cooked. Cooked means the tech is falling behind.</text>
  </g>

  <line x1="600" y1="185" x2="600" y2="505" stroke="${palette.border}" stroke-width="1.5" />
  ${vendorBars}

  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="Inter,system-ui,sans-serif" font-size="14" fill="${palette.muted}">${sharedSummary}</text>
  <text x="1112" y="562" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="14" fill="${palette.fg}">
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
  "aiNative",
];

export function buildCompareCardSvg(
  primary: BoomerResult,
  secondary: BoomerResult,
  opts: CardOptions = {},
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

  const markA = cardLogoSvg(opts.logos, primary.company.domain, 0, 2, 32);
  const markB = cardLogoSvg(opts.logos, secondary.company.domain, -32, 2, 32);
  const nameA = escapeXml(truncateText(primary.company.name, markA ? 18 : 20));
  const nameB = escapeXml(truncateText(secondary.company.name, markB ? 18 : 20));
  const scoreA = levelA && primary.score !== null ? displayScore(primary, true) : "—";
  const scoreB = levelB && secondary.score !== null ? displayScore(secondary, true) : "—";
  const verdictA = escapeXml(
    levelA
      ? (reportWarning(primary, reviewA.pending) ?? `cooked · ${levelA.name}`)
      : "No score yet",
  );
  const verdictB = escapeXml(
    levelB
      ? (reportWarning(secondary, reviewB.pending) ?? `cooked · ${levelB.name}`)
      : "No score yet",
  );
  const verdictColorA = reviewA.pending ? "#b45309" : accentA;
  const verdictColorB = reviewB.pending ? "#b45309" : accentB;
  const deltaText = escapeXml(truncateText(compareDeltaHeadline(primary, secondary), 78));
  const methodLabel = truncateText(
    primary.methodVersion ?? secondary.methodVersion ?? CURRENT_METHOD_VERSION,
    24,
  );

  const showLegacy = ![primary, secondary].some((r) => r.metrics.some((m) => m.key === "aiNative"));
  const cellsSvg = COMPARE_METRIC_KEYS.map((item, idx) => {
    const key = showLegacy && item === "aiNative" ? "toolTiers" : item;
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
        ? `${Number(valA.toFixed(1))}%` +
          (mA && metricEvidence(mA) === "provisional" ? " · Limited" : "")
        : unscoredLabel(mA);
    const txtB =
      valB !== null
        ? `${Number(valB.toFixed(1))}%` +
          (mB && metricEvidence(mB) === "provisional" ? " · Limited" : "")
        : unscoredLabel(mB);

    return `
      <g transform="translate(${x}, ${y})">
        <text x="0" y="0" font-family="Inter,system-ui,sans-serif" font-size="16" font-weight="700" fill="${palette.fg}">${label}</text>
        <text x="${barW}" y="0" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="14" font-weight="700" fill="${colorA}">${escapeXml(txtA)} <tspan fill="${palette.muted}" font-weight="400">vs</tspan> <tspan fill="${colorB}">${escapeXml(txtB)}</tspan></text>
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

  <g transform="translate(88, 56)">
    ${levelA && !reviewA.pending ? artImage(opts.art, levelA, 0, 0, 116) : ""}
    <g transform="translate(${levelA && !reviewA.pending && opts.art?.[levelA.id] ? 132 : 0}, 0)">
      ${markA}
      <text x="${markA ? 40 : 0}" y="28" font-family="Inter,system-ui,sans-serif" font-size="25" font-weight="700" fill="${palette.fg}">${nameA}</text>
      <text x="0" y="84" font-family="Inter,system-ui,sans-serif" font-size="54" font-weight="700" letter-spacing="-1.5" fill="${accentA}">${scoreA}</text>
      <text x="0" y="110" font-family="Inter,system-ui,sans-serif" font-size="18" font-weight="700" fill="${verdictColorA}">${verdictA}</text>
    </g>
  </g>

  <g transform="translate(566, 94)">
    <rect width="68" height="40" rx="20" fill="${palette.panel}" stroke="${palette.border}" stroke-width="1.5" />
    <text x="34" y="26" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="16" font-weight="700" fill="${palette.ember}">VS</text>
  </g>

  <g transform="translate(1112, 56)">
    ${levelB && !reviewB.pending ? artImage(opts.art, levelB, -116, 0, 116) : ""}
    <g transform="translate(${levelB && !reviewB.pending && opts.art?.[levelB.id] ? -132 : 0}, 0)">
      ${markB}
      <text x="${markB ? -40 : 0}" y="28" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="25" font-weight="700" fill="${palette.fg}">${nameB}</text>
      <text x="0" y="84" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="54" font-weight="700" letter-spacing="-1.5" fill="${accentB}">${scoreB}</text>
      <text x="0" y="110" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="18" font-weight="700" fill="${verdictColorB}">${verdictB}</text>
    </g>
  </g>

  <rect x="88" y="182" width="1024" height="36" rx="10" fill="${palette.panel}" />
  <text x="600" y="205" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="16" font-weight="600" fill="${palette.fg}">${deltaText}</text>

  ${cellsSvg}

  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="Inter,system-ui,sans-serif" font-size="15" fill="${palette.muted}">${escapeXml(COOKED_EXPLAINER)}</text>
  <text x="1112" y="562" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="13" fill="${palette.fg}">
    <tspan fill="${palette.ember}" font-weight="700">Boomer Index</tspan> · ${escapeXml(methodLabel)} · ${escapeXml(displayDate(primary.researchedAt))} vs ${escapeXml(displayDate(secondary.researchedAt))}
  </text>
</svg>`;
}

export function buildUnscoredCompareCardSvg(
  domainA: string,
  domainB: string,
  opts: CardOptions = {},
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
  const markA = cardLogoSvg(opts.logos, cleanA, 88, 87, 52);
  const markB = cardLogoSvg(opts.logos, cleanB, markA ? 144 : 88, 87, 52);
  const headline = escapeXml(truncateText(`${cleanA} vs ${cleanB}`, 38));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${headline} Boomer Index Comparison">
  <rect width="1200" height="630" fill="${palette.bg}" />
  <rect x="40" y="36" width="1120" height="558" rx="28" fill="${palette.card}" stroke="${palette.fg}" stroke-width="2.5" />
  ${markA}${markB}
  <text x="${markA && markB ? 208 : markA || markB ? 152 : 88}" y="130" font-family="Inter,system-ui,sans-serif" font-size="40" font-weight="700" fill="${palette.fg}">${headline}</text>
  <text x="88" y="168" font-family="Inter,system-ui,sans-serif" font-size="18" fill="${palette.muted}">Whose tech is more cooked?</text>
  <text x="88" y="250" font-family="Inter,system-ui,sans-serif" font-size="60" font-weight="700" fill="${palette.muted}">No scores yet</text>
  <text x="88" y="292" font-family="Inter,system-ui,sans-serif" font-size="22" fill="${palette.muted}">Look both up at boomerindex.com/compare.</text>
  ${COOKED_LEVELS.map((l, k) => artImage(opts.art, l, 88 + k * 227, 320, 116)).join("")}
  <text x="88" y="478" font-family="Inter,system-ui,sans-serif" font-size="19" fill="${palette.fg}">${escapeXml(COOKED_EXPLAINER)}</text>
  <line x1="88" y1="528" x2="1112" y2="528" stroke="${palette.border}" stroke-width="1.5" />
  <text x="88" y="562" font-family="Inter,system-ui,sans-serif" font-size="15" fill="${palette.muted}">Public facts only, with links</text>
  <text x="1112" y="562" text-anchor="end" font-family="Inter,system-ui,sans-serif" font-size="15" fill="${palette.fg}">
    <tspan fill="${palette.ember}" font-weight="700">Boomer Index</tspan> · boomerindex.com
  </text>
</svg>`;
}
