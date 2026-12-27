import { CompanyLogo } from "@/components/company-logo";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  ArrowRight,
  GitBranch,
  Layers,
  Network,
  Search,
  ShieldAlert,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Frame, FramePanel } from "@/components/ui/frame";
import { heat } from "@/lib/levels";
import { sanitizeText } from "@/lib/safe-text";
import { getSupplyChainMap } from "@/lib/supply-chain.functions";
import type { SupplyChainBlastRadius, SupplyChainOverview } from "@/lib/supply-chain";

function ShockwaveRings({ radius }: { radius: SupplyChainBlastRadius }) {
  const hop1 = radius.hops.find((h) => h.hop === 1)?.companies.slice(0, 6) ?? [];
  const hop2Plus = radius.hops
    .filter((h) => h.hop >= 2)
    .flatMap((h) => h.companies)
    .slice(0, 8);

  const ringCoords = (count: number, r: number, phaseOffset: number) =>
    Array.from({ length: count }, (_, idx) => {
      const angle = phaseOffset + (idx / Math.max(1, count)) * Math.PI * 2;
      return {
        cx: 180 + Math.cos(angle) * r,
        cy: 130 + Math.sin(angle) * r,
      };
    });

  const innerPts = ringCoords(hop1.length, 62, -Math.PI / 2);
  const outerPts = ringCoords(hop2Plus.length, 108, -Math.PI / 3);
  const rootColor = radius.root.breached
    ? "var(--color-cooked, #e5484d)"
    : typeof radius.root.score === "number"
      ? heat(radius.root.score)
      : "var(--color-ember)";

  const safeRootName = sanitizeText(radius.root.name, 120);
  return (
    <div className="relative flex items-center justify-center rounded-xl border border-border/80 bg-background/60 p-3">
      <svg
        viewBox="48 0 264 260"
        className="h-auto w-full max-w-[264px]"
        role="img"
        aria-label={`Transitive blast radius shockwave rings for ${safeRootName}, ${radius.directCount} direct and ${radius.transitiveCount} indirect dependents`}
      >
        <circle
          cx="180"
          cy="130"
          r="108"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.14"
          strokeDasharray="4 4"
        />
        <circle cx="180" cy="130" r="62" fill="none" stroke="currentColor" strokeOpacity="0.22" />
        {innerPts.map((pt, idx) => (
          <line
            key={`l1-${hop1[idx]?.domain ?? idx}`}
            x1="180"
            y1="130"
            x2={pt.cx}
            y2={pt.cy}
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1.2"
          />
        ))}
        {outerPts.map((pt, idx) => {
          const anchor = innerPts[idx % Math.max(1, innerPts.length)] ?? { cx: 180, cy: 130 };
          return (
            <line
              key={`l2-${hop2Plus[idx]?.domain ?? idx}`}
              x1={anchor.cx}
              y1={anchor.cy}
              x2={pt.cx}
              y2={pt.cy}
              stroke="currentColor"
              strokeOpacity="0.16"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          );
        })}

        {[...hop1, ...hop2Plus].map((item, idx) => {
          const pt = idx < hop1.length ? innerPts[idx]! : outerPts[idx - hop1.length]!;
          const fill = typeof item.score === "number" ? heat(item.score) : "currentColor";
          const via = idx < hop1.length ? "" : ` via ${sanitizeText(item.viaName, 120)}`;
          return (
            <g key={item.domain}>
              <title>{`${sanitizeText(item.name, 120)} (${sanitizeText(item.domain, 253)})${via}`}</title>
              <circle cx={pt.cx} cy={pt.cy} r="12.5" fill={fill} />
              <foreignObject
                x={pt.cx - 10}
                y={pt.cy - 10}
                width="20"
                height="20"
                aria-hidden="true"
                pointerEvents="none"
              >
                <CompanyLogo domain={item.domain} name={item.name} size="xs" shape="circle" />
              </foreignObject>
            </g>
          );
        })}
        <g>
          <title>{`${safeRootName} · ${radius.totalAffected} affected`}</title>
          <circle cx="180" cy="130" r="21" fill={rootColor} />
          <foreignObject
            x="164"
            y="114"
            width="32"
            height="32"
            aria-hidden="true"
            pointerEvents="none"
          >
            <CompanyLogo domain={radius.root.domain} name={safeRootName} size="sm" shape="circle" />
          </foreignObject>
        </g>
      </svg>
    </div>
  );
}

function RadarHeader({ overview }: { overview?: SupplyChainOverview | undefined }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ember">
          <Network className="size-3.5" aria-hidden="true" /> Supply-Chain Shockwave Map
        </p>
        <h2
          id="supply-chain-title"
          className="mt-0.5 font-display text-2xl font-bold tracking-tight sm:text-3xl"
        >
          N-Hop Transitive Blast Radius
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Interactive dependency graph built from verified public sub-processor lists. Pick any hub
          vendor to trace direct (Hop 1) and cascading downstream (Hop 2+) contagion paths.
        </p>
      </div>
      {overview && (
        <div className="flex flex-wrap gap-2 font-mono text-xs">
          <Badge
            variant="outline"
            size="sm"
            className="bg-background/70 font-mono text-muted-foreground"
          >
            <strong className="text-foreground">{overview.companiesWithLists}</strong> mapped lists
          </Badge>
          <Badge
            variant="outline"
            size="sm"
            className="bg-background/70 font-mono text-muted-foreground"
          >
            <strong className="text-foreground">{overview.verifiedVendorEdges}</strong> vendor edges
          </Badge>
        </div>
      )}
    </div>
  );
}

function vendorChipClass(active: boolean): string {
  return `inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-xs px-2.5 py-1 text-xs font-medium transition ${
    active
      ? "paper-btn border-foreground/60 font-semibold text-foreground"
      : "paper-btn text-foreground"
  }`;
}

function SystemicHubsSelector({
  overview,
  focusDomain,
  filterQuery,
  filteredVendors,
  onFilterChange,
  onPickVendor,
}: {
  overview: SupplyChainOverview;
  focusDomain?: string | undefined;
  filterQuery: string;
  filteredVendors: SupplyChainOverview["searchableVendors"];
  onFilterChange: (next: string) => void;
  onPickVendor: (domain: string) => void;
}) {
  const showSearch = filterQuery.trim().length > 0;
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Systemic sub-processor hubs
        </span>
        <label className="relative flex w-full items-center sm:w-64">
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={filterQuery}
            onChange={(e) => onFilterChange(e.target.value)}
            placeholder="Filter vendor (e.g. cloudflare)"
            aria-label="Filter sub-processor vendors"
            className="paper-well h-9 w-full rounded-sm pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {showSearch
          ? filteredVendors.map((v) => (
              <button
                key={v.domain}
                type="button"
                onClick={() => onPickVendor(v.domain)}
                className={vendorChipClass(focusDomain === v.domain)}
              >
                <CompanyLogo domain={v.domain} name={v.name} size="xs" />
                <span className="min-w-0 break-words">{sanitizeText(v.name, 120)}</span>
                <span className="font-mono text-[10px] opacity-80">{v.dependentCount}</span>
              </button>
            ))
          : overview.topHubs.map((hub) => (
              <button
                key={hub.domain}
                type="button"
                onClick={() => onPickVendor(hub.domain)}
                className={vendorChipClass(focusDomain === hub.domain)}
              >
                {hub.breached && (
                  <AlertTriangle className="size-3 text-cooked" aria-hidden="true" />
                )}
                <CompanyLogo domain={hub.domain} name={hub.name} size="xs" />
                <span className="min-w-0 break-words">{sanitizeText(hub.name, 120)}</span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {hub.directDependents} ({hub.concentrationShare}%)
                </span>
              </button>
            ))}
      </div>
    </div>
  );
}

function FocusSummaryCard({
  focus,
  loading,
  onSelect,
}: {
  focus: SupplyChainBlastRadius;
  loading: boolean;
  onSelect: (domain: string) => void;
}) {
  return (
    <div className="space-y-3">
      <ShockwaveRings radius={focus} />
      <div className="rounded-xl border border-border bg-background/70 p-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <CompanyLogo domain={focus.root.domain} name={focus.root.name} size="sm" />
          <div className="min-w-0 flex-1 basis-24 break-words">
            <p className="font-display text-base font-bold text-foreground">
              {sanitizeText(focus.root.name, 120)}
            </p>
            <p className="font-mono text-[11px] text-muted-foreground">
              {sanitizeText(focus.root.domain, 253)}
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => onSelect(focus.root.domain)}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 font-medium text-foreground transition hover:border-ember hover:text-ember"
          >
            Inspect report <ArrowRight className="size-3" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-border/70 pt-2.5 text-center font-mono">
          <div>
            <p className="text-base font-bold text-foreground">{focus.totalAffected}</p>
            <p className="text-[10px] text-muted-foreground">Total impact</p>
          </div>
          <div>
            <p className="text-base font-bold text-foreground">{focus.directCount}</p>
            <p className="text-[10px] text-muted-foreground">Hop 1 direct</p>
          </div>
          <div>
            <p className="text-base font-bold text-foreground">{focus.transitiveCount}</p>
            <p className="text-[10px] text-muted-foreground">Hop 2+ cascade</p>
          </div>
        </div>
        {focus.impactedCohorts.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-border/70 pt-2.5">
            {focus.impactedCohorts.map((c) => (
              <span
                key={c.label}
                className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
              >
                {c.label}: {c.count}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CascadingExposurePanel({
  focus,
  currentHop,
  loading,
  onHopChange,
  onSelect,
  onPickVendor,
}: {
  focus: SupplyChainBlastRadius;
  currentHop: SupplyChainBlastRadius["hops"][number] | null;
  loading: boolean;
  onHopChange: (hop: number) => void;
  onSelect: (domain: string) => void;
  onPickVendor: (domain: string) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col justify-between rounded-xl border border-border bg-background/60 p-3 sm:p-4">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Layers className="size-4 text-ember" aria-hidden="true" />
            <span>Cascading exposure rings</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {focus.hops.map((h) => {
              const isSelected = currentHop?.hop === h.hop;
              return (
                <button
                  key={h.hop}
                  type="button"
                  onClick={() => onHopChange(h.hop)}
                  className={`rounded-md px-2.5 py-1 font-mono text-xs transition ${
                    isSelected
                      ? "bg-foreground text-background"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Hop {h.hop} ({h.count})
                </button>
              );
            })}
          </div>
        </div>

        {currentHop ? (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {currentHop.companies.slice(0, 12).map((company) => {
              const scoreNum = typeof company.score === "number" ? company.score : null;
              const prefix =
                currentHop.hop > 1
                  ? `via ${sanitizeText(company.viaName, 120)}`
                  : sanitizeText(company.domain, 253);
              const safePurpose = company.purpose ? sanitizeText(company.purpose, 200) : "";
              return (
                <button
                  key={company.domain}
                  type="button"
                  disabled={loading}
                  onClick={() => onSelect(company.domain)}
                  className="group flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border/80 bg-card px-3 py-2 text-left transition hover:border-ember"
                >
                  <CompanyLogo domain={company.domain} name={company.name} size="xs" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-foreground group-hover:text-ember">
                      {sanitizeText(company.name, 120)}
                    </p>
                    <p className="truncate font-mono text-[10px] text-muted-foreground">
                      {prefix}
                      {safePurpose ? ` · ${safePurpose}` : ""}
                    </p>
                  </div>
                  <span
                    className="shrink-0 font-mono text-xs font-bold tabular-nums"
                    style={{ color: scoreNum !== null ? heat(scoreNum) : undefined }}
                  >
                    {scoreNum ?? "—"}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="mt-4 text-xs text-muted-foreground">
            No downstream dependents mapped for {sanitizeText(focus.root.name, 120)} yet.
          </p>
        )}
        {currentHop && currentHop.companies.length > 12 && (
          <p className="mt-2 font-mono text-[11px] text-muted-foreground">
            Showing top 12 of {currentHop.companies.length} companies at Hop {currentHop.hop}. Full
            tree via <code>/api/public/v1/blast-radius</code>.
          </p>
        )}
      </div>

      {focus.downstreamVendors.length > 0 && (
        <div className="mt-4 border-t border-border/70 pt-3">
          <p className="mb-1.5 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <GitBranch className="size-3" aria-hidden="true" />
            {sanitizeText(focus.root.name, 120)} itself relies on {focus.downstreamVendors.length}{" "}
            mapped sub-processors:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {focus.downstreamVendors.slice(0, 8).map((v) => (
              <button
                key={v.domain}
                type="button"
                onClick={() => onPickVendor(v.domain)}
                className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground transition hover:border-ember hover:text-foreground"
              >
                {v.breached && <ShieldAlert className="size-3 text-cooked" aria-hidden="true" />}
                <CompanyLogo domain={v.domain} name={v.name} size="xs" />
                <span className="min-w-0 break-words">{sanitizeText(v.name, 120)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function BreachedHubsAlert({
  shockwaves,
  onPickVendor,
}: {
  shockwaves: SupplyChainOverview["recentShockwaves"];
  onPickVendor: (domain: string) => void;
}) {
  if (shockwaves.length === 0) return null;
  return (
    <Alert
      variant="destructive"
      role="region"
      aria-label="Active breached hubs in dependency graph"
      className="bg-cooked/5 p-3.5"
    >
      <ShieldAlert className="size-4 text-cooked" aria-hidden="true" />
      <AlertTitle className="font-mono text-xs font-semibold text-cooked">
        Active breached hubs in dependency graph
      </AlertTitle>
      <AlertDescription className="mt-2 flex flex-wrap gap-1.5">
        {shockwaves.map((sw) => (
          <button
            key={sw.root.domain}
            type="button"
            onClick={() => onPickVendor(sw.root.domain)}
            className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-cooked/30 bg-background px-2.5 py-1 text-xs font-medium text-foreground transition hover:border-cooked"
          >
            <CompanyLogo domain={sw.root.domain} name={sw.root.name || sw.root.domain} size="xs" />
            <span className="min-w-0 break-words">
              {sw.root.name ? sanitizeText(sw.root.name, 120) : sanitizeText(sw.root.domain, 253)} →{" "}
              <span className="font-mono text-cooked">{sw.totalAffected}</span> impacted
            </span>
          </button>
        ))}
      </AlertDescription>
    </Alert>
  );
}

export function SupplyChainRadar({
  onSelect,
  loading,
}: {
  onSelect: (domain: string) => void;
  loading: boolean;
}) {
  const fetchMap = useServerFn(getSupplyChainMap);
  const [selectedVendor, setSelectedVendor] = useState<string | undefined>(undefined);
  const [filterQuery, setFilterQuery] = useState("");
  const [activeHop, setActiveHop] = useState<number>(1);

  const { data, isPending } = useQuery({
    queryKey: ["supply-chain-map", selectedVendor ?? "default"],
    queryFn: () => fetchMap({ data: selectedVendor ? { vendor: selectedVendor } : {} }),
    staleTime: 60_000,
  });

  const overview = data?.overview;
  const focus = data?.focusBlastRadius;

  const filteredVendors = useMemo(() => {
    const list = overview?.searchableVendors ?? [];
    const q = filterQuery.trim().toLowerCase();
    if (!q) return list.slice(0, 10);
    return list
      .filter((v) => v.name.toLowerCase().includes(q) || v.domain.toLowerCase().includes(q))
      .slice(0, 10);
  }, [overview?.searchableVendors, filterQuery]);

  const currentHop = useMemo(() => {
    if (!focus?.hops.length) return null;
    return focus.hops.find((h) => h.hop === activeHop) ?? focus.hops[0] ?? null;
  }, [focus, activeHop]);

  const pickVendor = (domain: string) => {
    setSelectedVendor(domain);
    setActiveHop(1);
  };

  return (
    <section id="supply-chain" aria-labelledby="supply-chain-title" className="mt-6 scroll-mt-24">
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-7">
          <RadarHeader overview={overview} />

          {isPending && !overview ? (
            <div className="paper-well mt-6 rounded-sm p-6 text-center text-sm text-muted-foreground">
              Mapping sub-processor dependencies across indexed companies…
            </div>
          ) : !overview || overview.topHubs.length === 0 ? (
            <div className="paper-well mt-6 rounded-sm border-dashed p-6 text-center text-sm text-muted-foreground">
              Sub-processor lists are still draining. As public trust-center lists land, upstream
              concentration hubs and shockwave paths appear here automatically without extra API
              calls.
            </div>
          ) : (
            <div className="mt-6 space-y-6">
              <SystemicHubsSelector
                overview={overview}
                focusDomain={focus?.root.domain}
                filterQuery={filterQuery}
                filteredVendors={filteredVendors}
                onFilterChange={setFilterQuery}
                onPickVendor={pickVendor}
              />
              {focus && (
                <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
                  <FocusSummaryCard focus={focus} loading={loading} onSelect={onSelect} />
                  <CascadingExposurePanel
                    focus={focus}
                    currentHop={currentHop}
                    loading={loading}
                    onHopChange={setActiveHop}
                    onSelect={onSelect}
                    onPickVendor={pickVendor}
                  />
                </div>
              )}
              <BreachedHubsAlert shockwaves={overview.recentShockwaves} onPickVendor={pickVendor} />
            </div>
          )}
        </FramePanel>
      </Frame>
    </section>
  );
}
