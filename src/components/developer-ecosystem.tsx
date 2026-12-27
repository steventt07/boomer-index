import { CompanyLogo } from "@/components/company-logo";
import { useSiteOrigin } from "@/hooks/use-site-origin";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Globe,
  Layers,
  Link2,
  Loader2,
  ShieldCheck,
  Terminal,
  Upload,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Frame, FramePanel } from "@/components/ui/frame";
import { checkDomainHygiene } from "@/lib/hygiene.functions";
import { companyPagePath } from "@/lib/company-seo";
import { heat } from "@/lib/levels";
import { MANIFEST_LOGOS } from "@/lib/manifest-logos";
import { PUBLIC_MCP_TOOLS } from "@/lib/mcp-registry";
import { McpToolReference } from "@/components/mcp-tool-reference";
import { browserCardLogos } from "@/lib/card-logos";
import { buildStackScoreCardSvg } from "@/lib/share-card";
import { inspectStackDomains, MAX_STACK_DOMAINS, STACK_PRESETS } from "@/lib/stack-audit";
import { sanitizeMultilineText, sanitizeText } from "@/lib/safe-text";
import { extractVendorsFromManifest, type VendorMatch } from "@/lib/stack-extractor";
import { auditVendorStack } from "@/lib/stack-audit.functions";

type TabId = "audit" | "hygiene" | "badges" | "mcp";

const TABS: ReadonlyArray<{ id: TabId; label: string; icon: typeof ShieldCheck }> = [
  { id: "audit", label: "Stack Auditor", icon: Layers },
  { id: "hygiene", label: "Free Hygiene Check", icon: Globe },
  { id: "badges", label: "Badges & CI Gate", icon: Terminal },
  { id: "mcp", label: "AI Agents & MCP", icon: Bot },
];

const HYGIENE_PRESETS = ["stripe.com", "cloudflare.com", "github.com", "openai.com"] as const;

type StackAuditData = Extract<Awaited<ReturnType<typeof auditVendorStack>>, { ok: true }>["audit"];
type HygieneAuditData = Extract<
  Awaited<ReturnType<typeof checkDomainHygiene>>,
  { ok: true }
>["audit"];

function cleanDomainForBadge(badgeDomain: string): string {
  const cleaned = badgeDomain
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0];
  return cleaned && cleaned.includes(".") ? cleaned : "stripe.com";
}

function getMutationError(
  data: { ok: boolean; message?: string } | undefined,
  isError: boolean,
  fallback: string,
): string | null {
  if (data && !data.ok) return sanitizeText(data.message ?? fallback, 300);
  if (isError) return fallback;
  return null;
}

function hygienePillClass(status: string): string {
  if (status === "pass") return "bg-fresh/15 text-fresh";
  if (status === "warn") return "bg-amber-500/15 text-amber-600 dark:text-amber-400";
  if (status === "fail") return "bg-cooked/15 text-cooked";
  return "bg-muted text-muted-foreground";
}

function buildDeveloperSnippets(params: {
  origin: string;
  cleanBadgeDomain: string;
  domainsText: string;
  includeManifestAction: boolean;
  failOnUnscored: boolean;
  maxScore: number;
  blockBreached: boolean;
  blockCriticalSubprocessor: boolean;
}) {
  const {
    origin,
    cleanBadgeDomain,
    domainsText,
    includeManifestAction,
    maxScore,
    blockBreached,
    blockCriticalSubprocessor,
  } = params;
  const badgeMarkdown = `[![Boomer Index](${origin}/api/public/badge?domain=${encodeURIComponent(cleanBadgeDomain)})](${origin}${companyPagePath(cleanBadgeDomain)})`;
  const { domains: parsedCurrentDomains, invalid } = inspectStackDomains(domainsText);
  const invalidInput = Boolean(
    invalid || !parsedCurrentDomains.length || parsedCurrentDomains.length > MAX_STACK_DOMAINS,
  );
  const stackShareUrl = `${origin}/?stack=${encodeURIComponent(parsedCurrentDomains.join(","))}#developers`;
  const manifestLine = includeManifestAction
    ? 'manifest-files: "package.json, .env.example"\n    '
    : "";
  const sanitizedDomains = parsedCurrentDomains.join(", ");
  const actionYaml = invalidInput
    ? ""
    : `- name: Vendor risk gate
  uses: steventt07/boomer-index@main
  with:
    ${manifestLine}domains: "${sanitizedDomains}"
    max-score: "${maxScore}"
    block-breached: "${String(blockBreached)}"
    block-active-critical: "true"
    fail-on-unscored: "${String(params.failOnUnscored)}"
    block-critical-subprocessor: "${String(blockCriticalSubprocessor)}"`;
  const curlGateCmd = `curl -fsS "${origin}/api/public/v1/verify?domain=${encodeURIComponent(cleanBadgeDomain)}&maxScore=${maxScore}&blockBreached=${String(blockBreached)}&strictStatus=true"`;
  const mcpConfigJson = JSON.stringify(
    { mcpServers: { "boomer-index": { type: "http", url: `${origin}/api/public/mcp` } } },
    null,
    2,
  );
  return { badgeMarkdown, stackShareUrl, actionYaml, curlGateCmd, mcpConfigJson };
}

function StackAuditResultsPanel({
  auditData,
  stackShareUrl,
  copiedId,
  loading,
  onCopySnippet,
  onDownloadSvg,
  onSelect,
  onLookup,
}: {
  auditData: StackAuditData;
  stackShareUrl: string;
  copiedId: string | null;
  loading: boolean;
  onCopySnippet: (id: string, text: string) => void;
  onDownloadSvg: () => void;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
}) {
  const linkCopied = copiedId === "stack-link";
  const mdCopied = copiedId === "audit-md";
  return (
    <div className="space-y-4">
      <Alert
        variant={auditData.overallPass ? "success" : "destructive"}
        className={
          auditData.overallPass
            ? "border-fresh/35 bg-fresh/10 p-4"
            : "border-cooked/35 bg-cooked/10 p-4"
        }
      >
        {auditData.overallPass ? (
          <CheckCircle2 className="size-5 text-fresh" aria-hidden="true" />
        ) : (
          <XCircle className="size-5 text-cooked" aria-hidden="true" />
        )}
        <AlertTitle className="font-display text-base font-bold tracking-[-0.01em] text-foreground">
          {auditData.overallPass ? "Stack Policy Passed" : "Stack Policy Failed"} ·{" "}
          {auditData.passCount}/{auditData.requestedCount} passed
        </AlertTitle>
        <AlertDescription className="font-mono text-xs text-muted-foreground">
          Stack average:{" "}
          <strong className="text-foreground">
            {auditData.stackScore !== null ? `${auditData.stackScore}% cooked` : "n/a"}
          </strong>{" "}
          · Worst:{" "}
          <strong className="text-foreground">
            {auditData.worstScore !== null && auditData.worstDomain
              ? `${auditData.worstDomain} (${auditData.worstScore})`
              : "n/a"}
          </strong>{" "}
          · Breached: <strong className="text-foreground">{auditData.breachedCount}</strong>
        </AlertDescription>
        <AlertAction className="flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onCopySnippet("stack-link", stackShareUrl)}
            className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            {linkCopied ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Link2 className="size-3.5" aria-hidden="true" />
            )}
            {linkCopied ? "Copied link" : "Copy Stack Link"}
          </button>
          <button
            type="button"
            onClick={onDownloadSvg}
            className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Stack SVG Card
          </button>
          <button
            type="button"
            onClick={() => onCopySnippet("audit-md", auditData.markdownReport)}
            className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            {mdCopied ? (
              <Check className="size-3.5 text-fresh" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            {mdCopied ? "Copied Markdown" : "Copy Markdown Audit"}
          </button>
        </AlertAction>
      </Alert>

      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {auditData.vendors.map((v) => (
          <button
            key={v.domain}
            type="button"
            disabled={loading}
            onClick={() => (v.scored ? onSelect(v.domain) : onLookup(v.domain))}
            className="flex flex-col justify-between rounded-xl border border-border bg-background/70 p-3.5 text-left transition hover:border-ember"
          >
            <div className="flex min-w-0 items-center gap-2">
              <CompanyLogo
                domain={v.scored ? (v.canonicalDomain ?? v.domain) : v.domain}
                name={v.companyName}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-sm text-foreground">
                  {sanitizeText(v.companyName, 120)}
                </p>
                <p className="truncate font-mono text-[11px] text-muted-foreground">
                  {sanitizeText(v.domain, 253)}
                </p>
              </div>
              <span
                className="shrink-0 font-mono text-lg font-bold tabular-nums"
                style={{ color: v.score !== null ? heat(v.score) : undefined }}
              >
                {v.score === null
                  ? "—"
                  : v.scored && v.scoreBasis === "percentile"
                    ? v.score + "%"
                    : v.score + " raw"}
              </span>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-border/60 pt-2 text-[11px]">
              <span
                className={`rounded-full px-2 py-0.5 font-mono font-semibold ${
                  v.pass ? "bg-fresh/15 text-fresh" : "bg-cooked/15 text-cooked"
                }`}
              >
                {v.pass ? "PASS" : "FAIL"}
              </span>
              <span className="truncate text-muted-foreground">
                {v.scored ? sanitizeText(v.verdict ?? "Incomplete", 100) : "Click to research live"}
              </span>
            </div>
            {!v.pass && v.reasons.length > 0 && (
              <p className="mt-1.5 line-clamp-2 text-[11px] text-cooked">
                {sanitizeText(v.reasons[0], 240)}
              </p>
            )}
          </button>
        ))}
      </div>

      {auditData.sharedSubprocessors.length > 0 && (
        <div className="rounded-xl border border-border bg-background/60 p-4">
          <h3 className="flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <AlertTriangle className="size-3.5 text-ember" aria-hidden="true" />
            Shared sub-processor single points of failure
          </h3>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {auditData.sharedSubprocessors.slice(0, 8).map((sp) => (
              <div
                key={sp.key}
                className={`inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                  sp.breached
                    ? "border-cooked/40 bg-cooked/10 text-foreground"
                    : "border-border bg-card text-foreground"
                }`}
              >
                <CompanyLogo domain={sp.domain} name={sp.name} size="xs" />
                <span className="break-words font-semibold">{sanitizeText(sp.name, 120)}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  · {sp.count}/{auditData.requestedCount} ({sp.sharePct}%)
                </span>
                {sp.breached && (
                  <span className="ml-1.5 rounded bg-cooked/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cooked">
                    {sanitizeText(sp.hackSeverity ?? "breached", 40)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StackAuditorTab({
  domainsText,
  extractedMatches,
  scanLabel,
  isDragging,
  maxScore,
  blockBreached,
  blockCriticalSubprocessor,
  failOnUnscored,
  isPending,
  auditError,
  auditData,
  stackShareUrl,
  copiedId,
  loading,
  fileInputRef,
  onDomainsChange,
  onDragChange,
  onDrop,
  onFileChange,
  onMaxScoreChange,
  onBlockBreachedChange,
  onBlockSubprocessorChange,
  onFailOnUnscoredChange,
  onRunAudit,
  onCopySnippet,
  onDownloadSvg,
  onSelect,
  onLookup,
}: {
  domainsText: string;
  extractedMatches: VendorMatch[];
  scanLabel: string | null;
  isDragging: boolean;
  maxScore: number;
  blockBreached: boolean;
  blockCriticalSubprocessor: boolean;
  failOnUnscored: boolean;
  isPending: boolean;
  auditError: string | null;
  auditData: StackAuditData | null;
  stackShareUrl: string;
  copiedId: string | null;
  loading: boolean;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onDomainsChange: (next: string) => void;
  onDragChange: (dragging: boolean) => void;
  onDrop: (e: DragEvent<HTMLDivElement>) => void;
  onFileChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onMaxScoreChange: (next: number) => void;
  onBlockBreachedChange: (next: boolean) => void;
  onBlockSubprocessorChange: (next: boolean) => void;
  onFailOnUnscoredChange: (next: boolean) => void;
  onRunAudit: () => void;
  onCopySnippet: (id: string, text: string) => void;
  onDownloadSvg: () => void;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
}) {
  return (
    <div role="tabpanel" aria-label="Stack Auditor" className="mt-6 space-y-5">
      <div className="paper-clipping space-y-3 rounded-sm p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Vendor stack presets
          </span>
          <div className="flex flex-wrap gap-1.5">
            {STACK_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => onDomainsChange(preset.domains.join(", "))}
                title={preset.description}
                className="paper-btn inline-flex min-h-9 items-center gap-2 rounded-xs px-2.5 py-1 text-xs font-medium text-foreground transition"
              >
                <span className="inline-flex -space-x-1" aria-hidden="true">
                  {preset.domains.slice(0, 3).map((domain) => (
                    <CompanyLogo
                      key={domain}
                      src={MANIFEST_LOGOS.get(domain)}
                      name={domain}
                      size="xs"
                      shape="circle"
                    />
                  ))}
                </span>
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <label className="block text-xs font-medium text-foreground">
          Domains (comma or newline separated, up to 25)
          <textarea
            rows={2}
            value={domainsText}
            onChange={(e) => onDomainsChange(e.target.value)}
            placeholder="openai.com, anthropic.com, stripe.com, cloudflare.com"
            className="paper-well mt-1.5 w-full rounded-sm p-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
          />
        </label>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            onDragChange(true);
          }}
          onDragLeave={() => onDragChange(false)}
          onDrop={onDrop}
          className={`flex flex-col gap-2 rounded-lg border border-dashed p-3 text-xs transition sm:flex-row sm:items-center sm:justify-between ${
            isDragging ? "border-ember bg-ember/10" : "border-border bg-card/60"
          }`}
        >
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 font-medium text-foreground">
              <FileCode2 className="size-3.5 shrink-0 text-ember" aria-hidden="true" />
              <span>
                Auto-extract from <code className="font-mono">package.json</code>,{" "}
                <code className="font-mono">requirements.txt</code>, or{" "}
                <code className="font-mono">.env.example</code>
              </span>
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Parsed 100% locally in your browser — secret values after{" "}
              <code className="font-mono">=</code> are never read or sent.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.txt,.toml,.env,.example"
              aria-label="Upload manifest file"
              onChange={onFileChange}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition hover:border-ember"
            >
              <Upload className="size-3" aria-hidden="true" />
              Scan local file
            </button>
          </div>
        </div>

        {scanLabel && (
          <div className="space-y-1.5 rounded-lg border border-border/80 bg-card px-3 py-2 text-xs">
            <p className="font-mono text-[11px] font-semibold text-foreground">
              {sanitizeText(scanLabel, 160)}
            </p>
            {extractedMatches.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {extractedMatches.slice(0, 12).map((match) => (
                  <Badge
                    key={`${match.domain}-${match.matchedToken}`}
                    variant="outline"
                    size="xs"
                    className="h-auto max-w-full justify-start gap-1.5 bg-background py-1 font-mono whitespace-normal text-muted-foreground"
                  >
                    <CompanyLogo
                      src={MANIFEST_LOGOS.get(match.domain)}
                      name={match.domain}
                      size="xs"
                    />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <strong className="text-foreground">{sanitizeText(match.domain, 253)}</strong>{" "}
                      ← {sanitizeText(match.matchedToken, 80)}
                    </span>
                  </Badge>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <label className="inline-flex items-center gap-2 font-medium text-foreground">
              <span>Max score</span>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={maxScore}
                onChange={(e) => onMaxScoreChange(Number(e.target.value))}
                className="w-24 accent-ember"
              />
              <span className="w-8 font-mono font-bold tabular-nums">{maxScore}</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-muted-foreground">
              <input
                type="checkbox"
                checked={blockBreached}
                onChange={(e) => onBlockBreachedChange(e.target.checked)}
                className="size-3.5 accent-ember"
              />
              Also block five-year incident flags
            </label>
            <label className="inline-flex items-center gap-1.5 text-muted-foreground">
              <input
                type="checkbox"
                checked={blockCriticalSubprocessor}
                onChange={(e) => onBlockSubprocessorChange(e.target.checked)}
                className="size-3.5 accent-ember"
              />
              Block critical sub-processor
            </label>
            <label className="inline-flex items-center gap-1.5 text-muted-foreground">
              <input
                type="checkbox"
                checked={failOnUnscored}
                onChange={(e) => onFailOnUnscoredChange(e.target.checked)}
                className="size-3.5 accent-ember"
              />
              Fail on unscored
            </label>
          </div>

          <button
            type="button"
            disabled={isPending}
            onClick={onRunAudit}
            className="paper-btn-ink inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-sm px-4 py-2 text-xs font-semibold transition disabled:opacity-50"
          >
            {isPending ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ShieldCheck className="size-3.5" aria-hidden="true" />
            )}
            Run cached stack audit
          </button>
        </div>
      </div>

      {auditError && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4 text-cooked" aria-hidden="true" />
          <AlertDescription className="text-xs text-cooked">{auditError}</AlertDescription>
        </Alert>
      )}

      {auditData && (
        <StackAuditResultsPanel
          auditData={auditData}
          stackShareUrl={stackShareUrl}
          copiedId={copiedId}
          loading={loading}
          onCopySnippet={onCopySnippet}
          onDownloadSvg={onDownloadSvg}
          onSelect={onSelect}
          onLookup={onLookup}
        />
      )}
    </div>
  );
}

function HygieneCheckTab({
  hygieneDomain,
  hygieneData,
  hygieneError,
  isPending,
  copiedId,
  onDomainChange,
  onRunHygiene,
  onCopySnippet,
}: {
  hygieneDomain: string;
  hygieneData: HygieneAuditData | null;
  hygieneError: string | null;
  isPending: boolean;
  copiedId: string | null;
  onDomainChange: (next: string) => void;
  onRunHygiene: (overrideDomain?: string) => void;
  onCopySnippet: (id: string, text: string) => void;
}) {
  return (
    <div role="tabpanel" aria-label="Free Hygiene Check" className="mt-6 space-y-5">
      <div className="space-y-3 rounded-xl border border-border bg-background/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-foreground">
              Live Passive DNS &amp; <code className="font-mono">security.txt</code> Audit
            </h3>
            <p className="text-[11px] text-muted-foreground">
              Checks public DoH (<code className="font-mono">DMARC</code>,{" "}
              <code className="font-mono">SPF</code>, <code className="font-mono">CAA</code>,{" "}
              <code className="font-mono">DNSSEC</code>) &amp;{" "}
              <code className="font-mono">/.well-known/security.txt</code> — zero paid credits.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {HYGIENE_PRESETS.map((presetDomain) => (
              <button
                key={presetDomain}
                type="button"
                onClick={() => {
                  onDomainChange(presetDomain);
                  onRunHygiene(presetDomain);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 font-mono text-[11px] text-muted-foreground transition hover:border-ember hover:text-foreground"
              >
                <CompanyLogo domain={presetDomain} name={presetDomain} size="xs" />
                {presetDomain}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onRunHygiene(undefined);
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <label className="flex-1 text-xs font-medium text-foreground">
            <span className="sr-only">Domain to check hygiene</span>
            <input
              type="text"
              value={hygieneDomain}
              onChange={(e) => onDomainChange(e.target.value)}
              placeholder="stripe.com"
              className="h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-xs text-foreground focus:border-ember focus:outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-ember disabled:opacity-50"
          >
            {isPending ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Globe className="size-3.5" aria-hidden="true" />
            )}
            Run free DNS &amp; security.txt check
          </button>
        </form>
      </div>

      {hygieneError && (
        <p
          role="alert"
          className="rounded-lg border border-cooked/30 bg-cooked/10 px-3 py-2 text-xs text-cooked"
        >
          {hygieneError}
        </p>
      )}

      {hygieneData && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-background/70 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-muted-foreground">
                <CompanyLogo domain={hygieneData.domain} name={hygieneData.domain} size="xs" />
                <span className="min-w-0 break-words">
                  {sanitizeText(hygieneData.domain, 253)} ·{" "}
                  {hygieneData.cached ? "Cached (10m)" : "Live passive"} check
                </span>
              </p>
              <p className="mt-0.5 text-sm text-foreground">
                {sanitizeText(hygieneData.metric.explanation, 500)}
              </p>
            </div>
            <div className="shrink-0 text-left sm:text-right">
              <span
                className="font-mono text-3xl font-bold tabular-nums"
                style={{
                  color:
                    hygieneData.metric.score !== null ? heat(hygieneData.metric.score) : undefined,
                }}
              >
                {hygieneData.metric.score ?? "—"}
              </span>
              <span className="ml-1 font-mono text-xs text-muted-foreground">/100</span>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {hygieneData.remediations.map((item) => {
              const snippetId = `hyg-${hygieneData.domain}-${item.check}`;
              const copied = copiedId === snippetId;
              return (
                <div
                  key={item.check}
                  className="flex flex-col justify-between rounded-xl border border-border bg-background/60 p-3.5 text-xs"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-foreground">
                        {sanitizeText(item.check, 80)}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${hygienePillClass(item.status)}`}
                      >
                        {sanitizeText(item.status, 40)}
                        {item.pointsLost > 0 ? ` · +${item.pointsLost} pts` : ""}
                      </span>
                    </div>
                    <p className="mt-1.5 font-semibold text-foreground">
                      {sanitizeText(item.title, 160)}
                    </p>
                    <p className="mt-1 text-muted-foreground">
                      {sanitizeText(item.recommendation, 400)}
                    </p>
                  </div>

                  {item.snippet && (
                    <div className="mt-3 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                          Recommended record / file
                        </span>
                        <button
                          type="button"
                          onClick={() => onCopySnippet(snippetId, item.snippet!)}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-ember hover:underline"
                        >
                          {copied ? (
                            <Check className="size-3 text-fresh" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3" aria-hidden="true" />
                          )}
                          {copied ? "Copied" : "Copy fix"}
                        </button>
                      </div>
                      <pre className="overflow-x-auto rounded-lg border border-border bg-card p-2.5 font-code text-[11px] text-muted-foreground">
                        {sanitizeMultilineText(item.snippet, 1000)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function BadgesAndCiTab({
  badgeDomain,
  cleanBadgeDomain,
  badgeMarkdown,
  curlGateCmd,
  actionYaml,
  includeManifestAction,
  copiedId,
  onBadgeDomainChange,
  onIncludeManifestChange,
  onCopySnippet,
}: {
  badgeDomain: string;
  cleanBadgeDomain: string;
  badgeMarkdown: string;
  curlGateCmd: string;
  actionYaml: string;
  includeManifestAction: boolean;
  copiedId: string | null;
  onBadgeDomainChange: (next: string) => void;
  onIncludeManifestChange: (next: boolean) => void;
  onCopySnippet: (id: string, text: string) => void;
}) {
  return (
    <div role="tabpanel" aria-label="Badges and CI Gate" className="mt-6 grid gap-5 lg:grid-cols-2">
      <div className="space-y-4 rounded-xl border border-border bg-background/60 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="flex-1 text-xs font-medium text-foreground">
            Domain for README badge &amp; verify check
            <input
              type="text"
              value={badgeDomain}
              onChange={(e) => onBadgeDomainChange(e.target.value)}
              placeholder="stripe.com"
              className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-xs text-foreground focus:border-ember focus:outline-none"
            />
          </label>
          <div className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5">
            <img
              src={`/api/public/badge?domain=${encodeURIComponent(cleanBadgeDomain)}`}
              alt={`Boomer Index badge for ${cleanBadgeDomain}`}
              height={24}
              className="h-6 min-w-0 w-auto object-contain"
            />
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-semibold text-foreground">Live GitHub README Badge</span>
            <button
              type="button"
              onClick={() => onCopySnippet("readme-snippet", badgeMarkdown)}
              className="inline-flex items-center gap-1 font-mono text-[11px] text-ember hover:underline"
            >
              {copiedId === "readme-snippet" ? (
                <Check className="size-3" />
              ) : (
                <Copy className="size-3" />
              )}
              {copiedId === "readme-snippet" ? "Copied" : "Copy Markdown"}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-border bg-card p-2.5 font-code text-[11px] text-muted-foreground">
            {badgeMarkdown}
          </pre>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-semibold text-foreground">Strict HTTP Verify Check</span>
            <button
              type="button"
              onClick={() => onCopySnippet("curl-snippet", curlGateCmd)}
              className="inline-flex items-center gap-1 font-mono text-[11px] text-ember hover:underline"
            >
              {copiedId === "curl-snippet" ? (
                <Check className="size-3" />
              ) : (
                <Copy className="size-3" />
              )}
              {copiedId === "curl-snippet" ? "Copied" : "Copy curl"}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-border bg-card p-2.5 font-code text-[11px] text-muted-foreground">
            {curlGateCmd}
          </pre>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-border bg-background/60 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-foreground">
              Reusable GitHub Action (
              <code className="font-mono">steventt07/boomer-index@main</code>)
            </h3>
            <p className="text-[11px] text-muted-foreground">
              Drops directly into PR workflows to gate risky vendors and print step summaries.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <input
                type="checkbox"
                checked={includeManifestAction}
                onChange={(e) => onIncludeManifestChange(e.target.checked)}
                className="size-3 accent-ember"
              />
              Auto-scan manifests
            </label>
            <button
              type="button"
              disabled={!actionYaml}
              onClick={() => onCopySnippet("action-yaml", actionYaml)}
              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 font-mono text-[11px] font-medium text-foreground hover:border-ember"
            >
              {copiedId === "action-yaml" ? (
                <Check className="size-3 text-fresh" />
              ) : (
                <Copy className="size-3" />
              )}
              {copiedId === "action-yaml" ? "Copied" : "Copy YAML"}
            </button>
          </div>
        </div>
        <pre
          tabIndex={0}
          aria-label="Action configuration"
          role="region"
          className="max-w-full overflow-x-auto rounded-lg border border-border bg-card p-3 font-code text-[11px] leading-relaxed text-muted-foreground"
        >
          {actionYaml || "Enter a valid stack in the audit tab before copying."}
        </pre>
      </div>
    </div>
  );
}

function McpStudioTab({
  mcpConfigJson,
  copiedId,
  onCopySnippet,
}: {
  mcpConfigJson: string;
  copiedId: string | null;
  onCopySnippet: (id: string, text: string) => void;
}) {
  return (
    <div role="tabpanel" aria-label="AI Agents and MCP" className="mt-6 grid gap-5 lg:grid-cols-2">
      <div className="space-y-3 rounded-xl border border-border bg-background/60 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-foreground">
              Stateless Streamable HTTP MCP Config
            </h3>
            <p className="text-[11px] text-muted-foreground">
              Reading needs no key. For a read-only connection, open{" "}
              <a href="/docs#analysis" className="underline">
                API &amp; MCP for analysis
              </a>
              .
            </p>
          </div>
          <button
            type="button"
            onClick={() => onCopySnippet("mcp-json", mcpConfigJson)}
            className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 font-mono text-[11px] font-medium text-foreground hover:border-ember"
          >
            {copiedId === "mcp-json" ? (
              <Check className="size-3 text-fresh" />
            ) : (
              <Copy className="size-3" />
            )}
            {copiedId === "mcp-json" ? "Copied" : "Copy JSON"}
          </button>
        </div>
        <pre
          tabIndex={0}
          aria-label="MCP configuration"
          role="region"
          className="max-w-full overflow-x-auto rounded-lg border border-border bg-card p-3 font-code text-[11px] leading-relaxed text-muted-foreground"
        >
          {mcpConfigJson}
        </pre>
        <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px]">
          <a
            href="/docs"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-foreground hover:border-ember"
          >
            Interactive API Docs
          </a>
          <a
            href="/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-muted-foreground hover:border-ember hover:text-foreground"
          >
            OpenAPI 3.1 <ExternalLink className="size-3" aria-hidden="true" />
          </a>
          <a
            href="/llms.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-muted-foreground hover:border-ember hover:text-foreground"
          >
            llms.txt <ExternalLink className="size-3" aria-hidden="true" />
          </a>
          <a
            href="/api/public/v1/leaderboard?view=analysis"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-muted-foreground hover:border-ember hover:text-foreground"
          >
            Dataset JSON <ExternalLink className="size-3" aria-hidden="true" />
          </a>
          <a
            href="/api/public/v1/leaderboard?view=analysis&format=csv"
            download
            className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-foreground hover:border-ember"
          >
            Download CSV
          </a>
          <a
            href="/.well-known/security.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-muted-foreground hover:border-ember hover:text-foreground"
          >
            security.txt <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      <div className="space-y-2 rounded-xl border border-border bg-background/60 p-4">
        <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Available MCP Tools ({PUBLIC_MCP_TOOLS.length})
        </h3>
        <McpToolReference />
      </div>
    </div>
  );
}

function resolveOverrideDomain(
  override: { base: string; value: string } | null,
  activeDomain?: string,
): string {
  const activeKey = activeDomain ?? "";
  if (override && override.base === activeKey) return override.value;
  return activeDomain ?? "stripe.com";
}

function formatManifestScanLabel(domainCount: number, filename: string): string {
  const target = filename || "manifest";
  if (domainCount <= 0) return `No matching vendor SDKs found in ${target}`;
  const suffix = domainCount === 1 ? "" : "s";
  return `Extracted ${domainCount} vendor${suffix} from ${target}`;
}

async function downloadStackSvgCard(audit: StackAuditData | undefined): Promise<void> {
  if (!audit) return;
  const logos = await browserCardLogos(
    audit.vendors.slice(0, 6).map((v) => (v.scored ? (v.canonicalDomain ?? v.domain) : v.domain)),
  );
  const svg = buildStackScoreCardSvg(audit, { logos });
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "boomer-stack-audit.svg";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function DeveloperToolTabs({
  tab,
  onTabChange,
}: {
  tab: TabId;
  onTabChange: (next: TabId) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Developer tools"
      className="paper-well inline-flex flex-wrap gap-1 rounded-sm p-1"
    >
      {TABS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          onClick={() => onTabChange(id)}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-xs px-3 py-1.5 text-xs font-semibold transition ${
            tab === id ? "paper-btn text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Icon className="size-3.5" aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

export function DeveloperEcosystemSection({
  activeDomain,
  initialStackDomains,
  onSelect,
  onLookup,
  loading,
}: {
  activeDomain?: string | undefined;
  initialStackDomains?: string | undefined;
  onSelect: (domain: string) => void;
  onLookup: (domain: string) => void;
  loading: boolean;
}) {
  const queryClient = useQueryClient();
  const runAuditFn = useServerFn(auditVendorStack);
  const runHygieneFn = useServerFn(checkDomainHygiene);
  const [tab, setTab] = useState<TabId>("audit");

  const [domainsText, setDomainsText] = useState(
    initialStackDomains || STACK_PRESETS[0]!.domains.join(", "),
  );
  const [extractedMatches, setExtractedMatches] = useState<VendorMatch[]>([]);
  const [scanLabel, setScanLabel] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [includeManifestAction, setIncludeManifestAction] = useState(true);
  const [maxScore, setMaxScore] = useState(60);
  const [blockBreached, setBlockBreached] = useState(false);
  const [blockCriticalSubprocessor, setBlockCriticalSubprocessor] = useState(false);
  const [failOnUnscored, setFailOnUnscored] = useState(false);
  const initialAutoAuditedRef = useRef<string | null>(null);

  const activeKey = activeDomain ?? "";
  const [hygieneOverride, setHygieneOverride] = useState<{ base: string; value: string } | null>(
    null,
  );
  const [badgeOverride, setBadgeOverride] = useState<{ base: string; value: string } | null>(null);
  const hygieneDomain = resolveOverrideDomain(hygieneOverride, activeDomain);
  const badgeDomain = resolveOverrideDomain(badgeOverride, activeDomain);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const origin = useSiteOrigin();
  const cleanBadgeDomain = useMemo(() => cleanDomainForBadge(badgeDomain), [badgeDomain]);

  const { domains, invalid } = inspectStackDomains(domainsText);
  const inputError = invalid
    ? "Remove invalid domains before auditing."
    : domains.length > MAX_STACK_DOMAINS
      ? "Found " +
        domains.length +
        " domains. Split the list into groups of up to " +
        MAX_STACK_DOMAINS +
        " before auditing."
      : !domains.length
        ? "Enter at least one domain to audit."
        : null;

  const auditMutation = useMutation({
    mutationFn: (overrideDomains?: string) =>
      runAuditFn({
        data: {
          domains: overrideDomains ?? domainsText,
          maxScore,
          blockBreached,
          blockCriticalSubprocessor,
          failOnUnscored,
        },
      }),
    onSuccess: (res, overrideDomains) => {
      if (res.ok) {
        queryClient.setQueryData(["stack-audit", overrideDomains ?? domainsText], res.audit);
      }
    },
  });

  const hygieneMutation = useMutation({
    mutationFn: (overrideDomain?: string) =>
      runHygieneFn({ data: { domain: overrideDomain ?? hygieneDomain } }),
    onSuccess: (res, overrideDomain) => {
      if (res.ok) {
        queryClient.setQueryData(["hygiene-audit", overrideDomain ?? hygieneDomain], res.audit);
      }
    },
  });

  const triggerAudit = auditMutation.mutate;
  useEffect(() => {
    if (
      inputError ||
      !initialStackDomains ||
      domainsText !== initialStackDomains ||
      initialAutoAuditedRef.current === initialStackDomains
    )
      return;
    initialAutoAuditedRef.current = initialStackDomains;
    triggerAudit(initialStackDomains);
  }, [initialStackDomains, triggerAudit, inputError, domainsText]);

  const applyManifestText = (text: string, filename: string) => {
    auditMutation.reset();
    const extracted = extractVendorsFromManifest(text, filename);
    setExtractedMatches(extracted.matches);
    if (extracted.omitted) {
      setDomainsText("");
      setScanLabel(
        "Found " +
          (extracted.domains.length + extracted.omitted) +
          " vendors. Split this file into groups of up to 25. No audit was started.",
      );
      return;
    }
    setScanLabel(formatManifestScanLabel(extracted.domains.length, filename));
    setDomainsText(extracted.domains.join(", "));
  };

  const handleManifestFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      applyManifestText(await file.text(), file.name);
    } catch {
      auditMutation.reset();
      setDomainsText("");
      setExtractedMatches([]);
      setScanLabel("Could not read the manifest. No audit was started.");
    }
  };

  const copySnippet = async (id: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(id);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts.
    }
  };

  const snippets = buildDeveloperSnippets({
    origin,
    cleanBadgeDomain,
    domainsText,
    includeManifestAction,
    failOnUnscored,
    maxScore,
    blockBreached,
    blockCriticalSubprocessor,
  });

  const auditData = auditMutation.data?.ok ? auditMutation.data.audit : null;
  const hygieneData = hygieneMutation.data?.ok ? hygieneMutation.data.audit : null;

  return (
    <section id="developers" aria-labelledby="developers-title" className="mt-6 scroll-mt-24">
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-7">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
                <Code2 className="size-3.5" aria-hidden="true" /> Open-Source Ecosystem
              </p>
              <h2
                id="developers-title"
                className="mt-0.5 font-display text-2xl font-bold tracking-tight sm:text-3xl"
              >
                Stack Auditor, CI Gate &amp; MCP Studio
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                Audit up to 25 vendor domains against cached Boomer Index scores, run free live DNS
                &amp; <code className="font-mono text-xs">security.txt</code> hygiene checks,
                generate GitHub README badges, or connect coding agents over Streamable HTTP MCP.{" "}
                <a href="/docs" className="font-semibold text-ember hover:underline">
                  Interactive API Docs →
                </a>
              </p>
            </div>
            <DeveloperToolTabs tab={tab} onTabChange={setTab} />
          </div>

          {tab === "audit" && (
            <StackAuditorTab
              domainsText={domainsText}
              extractedMatches={extractedMatches}
              scanLabel={scanLabel}
              isDragging={isDragging}
              maxScore={maxScore}
              blockBreached={blockBreached}
              blockCriticalSubprocessor={blockCriticalSubprocessor}
              failOnUnscored={failOnUnscored}
              isPending={auditMutation.isPending}
              auditError={
                inputError ??
                getMutationError(
                  auditMutation.data,
                  auditMutation.isError,
                  "Could not complete stack audit right now.",
                )
              }
              auditData={auditData}
              stackShareUrl={snippets.stackShareUrl}
              copiedId={copiedId}
              loading={loading}
              fileInputRef={fileInputRef}
              onDomainsChange={(value) => {
                auditMutation.reset();
                setScanLabel(null);
                setExtractedMatches([]);
                setDomainsText(value);
              }}
              onDragChange={setIsDragging}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                void handleManifestFile(e.dataTransfer.files?.[0]);
              }}
              onFileChange={(e) => {
                void handleManifestFile(e.target.files?.[0]);
                e.target.value = "";
              }}
              onMaxScoreChange={(value) => {
                auditMutation.reset();
                setMaxScore(value);
              }}
              onBlockBreachedChange={(value) => {
                auditMutation.reset();
                setBlockBreached(value);
              }}
              onBlockSubprocessorChange={(value) => {
                auditMutation.reset();
                setBlockCriticalSubprocessor(value);
              }}
              onFailOnUnscoredChange={(value) => {
                auditMutation.reset();
                setFailOnUnscored(value);
              }}
              onRunAudit={() => {
                if (!inputError) auditMutation.mutate(undefined);
              }}
              onCopySnippet={(id, text) => void copySnippet(id, text)}
              onDownloadSvg={() => void downloadStackSvgCard(auditData ?? undefined)}
              onSelect={onSelect}
              onLookup={onLookup}
            />
          )}

          {tab === "hygiene" && (
            <HygieneCheckTab
              hygieneDomain={hygieneDomain}
              hygieneData={hygieneData}
              hygieneError={getMutationError(
                hygieneMutation.data,
                hygieneMutation.isError,
                "Could not complete live hygiene check right now.",
              )}
              isPending={hygieneMutation.isPending}
              copiedId={copiedId}
              onDomainChange={(value) => setHygieneOverride({ base: activeKey, value })}
              onRunHygiene={(override) => hygieneMutation.mutate(override)}
              onCopySnippet={(id, text) => void copySnippet(id, text)}
            />
          )}

          {tab === "badges" && (
            <BadgesAndCiTab
              badgeDomain={badgeDomain}
              cleanBadgeDomain={cleanBadgeDomain}
              badgeMarkdown={snippets.badgeMarkdown}
              curlGateCmd={snippets.curlGateCmd}
              actionYaml={snippets.actionYaml}
              includeManifestAction={includeManifestAction}
              copiedId={copiedId}
              onBadgeDomainChange={(value) => setBadgeOverride({ base: activeKey, value })}
              onIncludeManifestChange={setIncludeManifestAction}
              onCopySnippet={(id, text) => void copySnippet(id, text)}
            />
          )}

          {tab === "mcp" && (
            <McpStudioTab
              mcpConfigJson={snippets.mcpConfigJson}
              copiedId={copiedId}
              onCopySnippet={(id, text) => void copySnippet(id, text)}
            />
          )}
        </FramePanel>
      </Frame>
    </section>
  );
}
