import { CompanyLogo } from "@/components/company-logo";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ExternalLink, X } from "lucide-react";
import { displayDate } from "@/lib/display-date";
import { cookedLevel, heat } from "@/lib/levels";
import {
  HACK_SEVERITY_LABELS,
  isNamedCompany,
  normalizeVendor,
  VENDOR_DOMAINS,
} from "@/lib/subprocessors";
import { getSubprocessors } from "@/lib/subprocessors.functions";
import type { PublicSubprocessors } from "@/lib/subprocessors.server";
import { sanitizeOptionalText, sanitizeText } from "@/lib/safe-text";
import { hostLabel } from "@/lib/url-host";

const INITIAL_VISIBLE = 12;

type SubprocessorVendorItem = PublicSubprocessors["vendors"][number];

function VendorRiskBadges({ vendor }: { vendor: SubprocessorVendorItem }) {
  if (!vendor.hackSeverity && !vendor.recentBreach && !vendor.kev) return null;
  const hasScoredHack =
    Boolean(vendor.hackSeverity) && typeof vendor.hackPoints === "number" && vendor.hackPoints > 0;
  const severityTone =
    vendor.hackSeverity === "critical" || vendor.hackSeverity === "high"
      ? "text-cooked"
      : "text-ember";

  return (
    <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[11px] font-medium">
      {hasScoredHack && vendor.hackSeverity && (
        <span className={severityTone} title={sanitizeOptionalText(vendor.hackSeverityReason, 200)}>
          {HACK_SEVERITY_LABELS[vendor.hackSeverity]} · +{vendor.hackPoints} pts
        </span>
      )}
      {vendor.recentBreach && <span className="text-cooked">Recent breach (24m)</span>}
      {vendor.kev && <span className="text-ember">CISA KEV (90d)</span>}
    </span>
  );
}

function VendorScoreStatus({ vendor }: { vendor: SubprocessorVendorItem }) {
  const linked = vendor.linked;
  if (linked !== null && !linked.incomplete && linked.score !== null) {
    return (
      <>
        <span
          className="block font-mono text-base font-semibold tabular-nums"
          style={{ color: heat(linked.score) }}
        >
          {linked.score}%
        </span>
        <span className="block text-[11px] text-muted-foreground">
          {cookedLevel(linked.score).short}
        </span>
      </>
    );
  }
  if (linked) {
    return (
      <span className="inline-block rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
        Incomplete
      </span>
    );
  }
  if (!vendor.recentBreach && !vendor.kev) {
    return <span className="text-xs text-muted-foreground">Not scored</span>;
  }
  return null;
}

function VendorContent({ vendor }: { vendor: SubprocessorVendorItem }) {
  const safeName = sanitizeText(vendor.name, 120);
  // An exact supplier can have a known brand before a report exists.
  const key = safeName.endsWith("…") ? "" : normalizeVendor(safeName);
  const logoDomain =
    vendor.linked?.domain ?? (Object.hasOwn(VENDOR_DOMAINS, key) ? VENDOR_DOMAINS[key] : undefined);
  const meta = [
    sanitizeOptionalText(vendor.purpose, 200),
    sanitizeOptionalText(vendor.location, 120),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <CompanyLogo src={vendor.linked?.logo} domain={logoDomain} name={safeName} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-medium leading-tight text-foreground">
          {safeName}
        </span>
        {meta && (
          <span className="mt-0.5 block break-words text-xs text-muted-foreground">{meta}</span>
        )}
        <VendorRiskBadges vendor={vendor} />
      </span>
      <span className="shrink-0 text-right">
        <VendorScoreStatus vendor={vendor} />
      </span>
    </>
  );
}

function SubprocessorStatusPill({ data }: { data: PublicSubprocessors | undefined }) {
  const penalty = data?.totalPenaltyPoints ?? 0;
  if (penalty > 0) {
    return (
      <span className="rounded-full border border-cooked/35 bg-cooked/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-cooked">
        {penalty} supplier risk pts
      </span>
    );
  }
  if (data?.status === "found") {
    return (
      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        Scored when breached · +0 pts
      </span>
    );
  }
  return (
    <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
      Missing list · +0 pts
    </span>
  );
}

function SubprocessorsFoundBody({
  data,
  loading,
  onSelect,
}: {
  data: PublicSubprocessors;
  loading: boolean;
  onSelect: (domain: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const vendors = data.vendors.filter((vendor) => isNamedCompany(vendor.name));
  const filtered = q
    ? vendors.filter(
        (vendor) =>
          vendor.name.toLowerCase().includes(q) ||
          (vendor.purpose?.toLowerCase().includes(q) ?? false) ||
          (vendor.location?.toLowerCase().includes(q) ?? false) ||
          (vendor.linked?.domain.toLowerCase().includes(q) ?? false),
      )
    : vendors;
  const visible = expanded || q.length > 0 ? filtered : filtered.slice(0, INITIAL_VISIBLE);

  return (
    <>
      {data.summary && (
        <p className="mt-3 text-sm text-foreground">{sanitizeText(data.summary, 400)}</p>
      )}
      {(data.sourceUrl || data.fetchedAt) && (
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {data.sourceUrl && (
            <a
              href={data.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono text-xs text-ember underline-offset-2 hover:underline"
            >
              {hostLabel(data.sourceUrl)} <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          )}
          {data.fetchedAt && (
            <span>
              Checked <time dateTime={data.fetchedAt}>{displayDate(data.fetchedAt)}</time>
            </span>
          )}
        </p>
      )}

      {vendors.length > INITIAL_VISIBLE && (
        <div className="relative mt-4 sm:max-w-xs">
          <label htmlFor="subprocessor-filter" className="sr-only">
            Filter sub-processors
          </label>
          <input
            id="subprocessor-filter"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter sub-processors…"
            className="h-11 w-full rounded-lg border border-input bg-background pl-3 pr-10 text-base outline-hidden focus:ring-2 focus:ring-ember/40 sm:h-10 sm:text-sm"
          />
          {filter.length > 0 && (
            <button
              type="button"
              onClick={() => setFilter("")}
              aria-label="Clear sub-processor filter"
              className="absolute right-1 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {visible.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          {vendors.length === 0
            ? "No named sub-processors listed."
            : `No sub-processors match “${sanitizeText(filter, 100)}”.`}
        </p>
      ) : (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {visible.map((vendor) => {
            const linked = vendor.linked;
            const safeVendorName = sanitizeText(vendor.name, 120);
            if (!linked) {
              return (
                <li key={vendor.name}>
                  <div className="flex h-full items-start justify-between gap-2 rounded-lg border border-border bg-background/60 p-3">
                    <VendorContent vendor={vendor} />
                  </div>
                </li>
              );
            }
            const scoreLabel =
              !linked.incomplete && linked.score !== null
                ? `${linked.score}% cooked, level ${cookedLevel(linked.score).name}`
                : "incomplete score";
            return (
              <li key={`${vendor.name}:${linked.domain}`}>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onSelect(linked.domain)}
                  aria-label={`${safeVendorName}, ${scoreLabel}. Open saved breakdown.`}
                  className="flex h-full min-h-11 w-full items-start justify-between gap-2 rounded-lg border border-border bg-background p-3 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember disabled:cursor-wait disabled:opacity-60"
                >
                  <VendorContent vendor={vendor} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {!q && vendors.length > INITIAL_VISIBLE && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember sm:w-auto"
        >
          {expanded ? "Show fewer" : `Show all ${vendors.length} sub-processors`}
        </button>
      )}
    </>
  );
}

export function SubprocessorsCard({
  domain,
  onSelect,
  loading,
}: {
  domain: string;
  onSelect: (domain: string) => void;
  loading: boolean;
}) {
  const read = useServerFn(getSubprocessors);
  const { data, isPending, isError } = useQuery({
    queryKey: ["subprocessors", domain],
    queryFn: () => read({ data: { domain } }),
    staleTime: 60_000,
    retry: false,
  });

  if (isPending) return null;

  return (
    <section
      aria-labelledby="subprocessors-title"
      className="mt-6 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="subprocessors-title" className="font-display text-xl font-bold">
          Sub-processors
        </h3>
        <SubprocessorStatusPill data={data} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Supplier risk points are shown separately. A supplier incident alone adds no direct incident
        points to the overall score.
      </p>

      {isError || !data ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Sub-processor context isn&apos;t available right now.
        </p>
      ) : (
        <>
          {data.usedByCount > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              Listed as a sub-processor by {data.usedByCount}{" "}
              {data.usedByCount === 1 ? "company" : "companies"} scored here.
            </p>
          )}
          {data.status === "pending" && (
            <p className="mt-4 text-sm text-muted-foreground">
              Sub-processor list hasn&apos;t been checked yet.
            </p>
          )}
          {data.status === "not_found" && (
            <p className="mt-4 text-sm text-muted-foreground">
              No public sub-processor list found.
              {data.fetchedAt && (
                <>
                  {" "}
                  Checked <time dateTime={data.fetchedAt}>{displayDate(data.fetchedAt)}</time>.
                </>
              )}
            </p>
          )}
          {data.status === "found" && (
            <SubprocessorsFoundBody data={data} loading={loading} onSelect={onSelect} />
          )}
        </>
      )}
    </section>
  );
}
