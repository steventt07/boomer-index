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
import { getSupplyChainMap } from "@/lib/supply-chain.functions";
import type { SupplyChainBlastRadius } from "@/lib/supply-chain";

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

  return (
    <div className="relative flex items-center justify-center rounded-xl border border-border/80 bg-background/60 p-3">
      <svg
        viewBox="0 0 360 260"
        className="h-56 w-full max-w-[360px]"
        role="img"
        aria-label={`Transitive blast radius shockwave rings for ${radius.root.name}`}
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

        {hop2Plus.map((item, idx) => {
          const pt = outerPts[idx]!;
          const fill = typeof item.score === "number" ? heat(item.score) : "currentColor";
          return (
            <g key={`o-${item.domain}`}>
              <circle cx={pt.cx} cy={pt.cy} r="5.5" fill={fill} fillOpacity="0.88" />
              <title>{`${item.name} (${item.domain}) via ${item.viaName}`}</title>
            </g>
          );
        })}

        {hop1.map((item, idx) => {
          const pt = innerPts[idx]!;
          const fill = typeof item.score === "number" ? heat(item.score) : "currentColor";
          return (
            <g key={`i-${item.domain}`}>
              <circle
                cx={pt.cx}
                cy={pt.cy}
                r="7.5"
                fill={fill}
                stroke="var(--color-card, #111)"
                strokeWidth="1.5"
              />
              <title>{`${item.name} (${item.domain})`}</title>
            </g>
          );
        })}

        <circle
          cx="180"
          cy="130"
          r="22"
          fill={rootColor}
          fillOpacity="0.18"
          stroke={rootColor}
          strokeWidth="2"
        />
        <text x="180" y="128" textAnchor="middle" className="fill-foreground text-[9px] font-bold">
          {radius.root.name.slice(0, 12)}
        </text>
        <text
          x="180"
          y="140"
          textAnchor="middle"
          className="fill-muted-foreground font-mono text-[8px]"
        >
          {radius.totalAffected} affected
        </text>
        <text
          x="180"
          y="18"
          textAnchor="middle"
          className="fill-muted-foreground font-mono text-[8px]"
        >
          Hop 1 direct ({radius.directCount}) · Hop 2+ transitive ({radius.transitiveCount})
        </text>
      </svg>
    </div>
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

  return (
    <section
      id="supply-chain"
      aria-labelledby="supply-chain-title"
      className="mx-auto mt-16 max-w-5xl scroll-mt-24 px-5"
    >
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-7">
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
                Interactive dependency graph built from verified public sub-processor lists. Pick
                any hub vendor to trace direct (Hop 1) and cascading downstream (Hop 2+) contagion
                paths.
              </p>
            </div>
            {overview && (
              <div className="flex flex-wrap gap-2 font-mono text-xs">
                <Badge
                  variant="outline"
                  size="sm"
                  className="bg-background/70 font-mono text-muted-foreground"
                >
                  <strong className="text-foreground">{overview.companiesWithLists}</strong> mapped
                  lists
                </Badge>
                <Badge
                  variant="outline"
                  size="sm"
                  className="bg-background/70 font-mono text-muted-foreground"
                >
                  <strong className="text-foreground">{overview.verifiedVendorEdges}</strong> vendor
                  edges
                </Badge>
              </div>
            )}
          </div>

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
              {/* Search + Top Systemic Hubs */}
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
                      onChange={(e) => setFilterQuery(e.target.value)}
                      placeholder="Filter vendor (e.g. cloudflare)"
                      aria-label="Filter sub-processor vendors"
                      className="paper-well h-9 w-full rounded-sm pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {filterQuery.trim()
                    ? filteredVendors.map((v) => {
                        const active = focus?.root.domain === v.domain;
                        return (
                          <button
                            key={v.domain}
                            type="button"
                            onClick={() => {
                              setSelectedVendor(v.domain);
                              setActiveHop(1);
                            }}
                            className={`inline-flex min-h-8 items-center gap-1.5 rounded-xs px-2.5 py-1 text-xs font-medium transition ${
                              active
                                ? "paper-btn border-foreground/60 font-semibold text-foreground"
                                : "paper-btn text-foreground"
                            }`}
                          >
                            <span>{v.name}</span>
                            <span className="font-mono text-[10px] opacity-80">
                              {v.dependentCount}
                            </span>
                          </button>
                        );
                      })
                    : overview.topHubs.map((hub) => {
                        const active = focus?.root.domain === hub.domain;
                        return (
                          <button
                            key={hub.domain}
                            type="button"
                            onClick={() => {
                              setSelectedVendor(hub.domain);
                              setActiveHop(1);
                            }}
                            className={`inline-flex min-h-8 items-center gap-1.5 rounded-xs px-2.5 py-1 text-xs font-medium transition ${
                              active
                                ? "paper-btn border-foreground/60 font-semibold text-foreground"
                                : "paper-btn text-foreground"
                            }`}
                          >
                            {hub.breached && (
                              <AlertTriangle className="size-3 text-cooked" aria-hidden="true" />
                            )}
                            <span>{hub.name}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {hub.directDependents} ({hub.concentrationShare}%)
                            </span>
                          </button>
                        );
                      })}
                </div>
              </div>

              {focus && (
                <div className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
                  <div className="space-y-3">
                    <ShockwaveRings radius={focus} />
                    <div className="rounded-xl border border-border bg-background/70 p-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-display text-base font-bold text-foreground">
                            {focus.root.name}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {focus.root.domain}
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
                          <p className="text-base font-bold text-foreground">
                            {focus.totalAffected}
                          </p>
                          <p className="text-[10px] text-muted-foreground">Total impact</p>
                        </div>
                        <div>
                          <p className="text-base font-bold text-foreground">{focus.directCount}</p>
                          <p className="text-[10px] text-muted-foreground">Hop 1 direct</p>
                        </div>
                        <div>
                          <p className="text-base font-bold text-foreground">
                            {focus.transitiveCount}
                          </p>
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

                  {/* Hop Breakdown & Dependent Companies */}
                  <div className="flex flex-col justify-between rounded-xl border border-border bg-background/60 p-4">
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
                                onClick={() => setActiveHop(h.hop)}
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
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          {currentHop.companies.slice(0, 12).map((company) => (
                            <button
                              key={company.domain}
                              type="button"
                              disabled={loading}
                              onClick={() => onSelect(company.domain)}
                              className="group flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-card px-3 py-2 text-left transition hover:border-ember"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-foreground group-hover:text-ember">
                                  {company.name}
                                </p>
                                <p className="truncate font-mono text-[10px] text-muted-foreground">
                                  {currentHop.hop > 1 ? `via ${company.viaName}` : company.domain}
                                  {company.purpose ? ` · ${company.purpose}` : ""}
                                </p>
                              </div>
                              <span
                                className="shrink-0 font-mono text-xs font-bold tabular-nums"
                                style={{
                                  color:
                                    typeof company.score === "number"
                                      ? heat(company.score)
                                      : undefined,
                                }}
                              >
                                {typeof company.score === "number" ? company.score : "—"}
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-4 text-xs text-muted-foreground">
                          No downstream dependents mapped for {focus.root.name} yet.
                        </p>
                      )}
                      {currentHop && currentHop.companies.length > 12 && (
                        <p className="mt-2 font-mono text-[11px] text-muted-foreground">
                          Showing top 12 of {currentHop.companies.length} companies at Hop{" "}
                          {currentHop.hop}. Full tree via <code>/api/public/v1/blast-radius</code>.
                        </p>
                      )}
                    </div>

                    {focus.downstreamVendors.length > 0 && (
                      <div className="mt-4 border-t border-border/70 pt-3">
                        <p className="mb-1.5 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                          <GitBranch className="size-3" aria-hidden="true" />
                          {focus.root.name} itself relies on {focus.downstreamVendors.length} mapped
                          sub-processors:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {focus.downstreamVendors.slice(0, 8).map((v) => (
                            <button
                              key={v.domain}
                              type="button"
                              onClick={() => {
                                setSelectedVendor(v.domain);
                                setActiveHop(1);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground transition hover:border-ember hover:text-foreground"
                            >
                              {v.breached && (
                                <ShieldAlert className="size-3 text-cooked" aria-hidden="true" />
                              )}
                              <span>{v.name}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {overview.recentShockwaves.length > 0 && (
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
                    {overview.recentShockwaves.map((sw) => (
                      <button
                        key={sw.root.domain}
                        type="button"
                        onClick={() => {
                          setSelectedVendor(sw.root.domain);
                          setActiveHop(1);
                        }}
                        className="rounded-md border border-cooked/30 bg-background px-2.5 py-1 text-xs font-medium text-foreground transition hover:border-cooked"
                      >
                        {sw.root.name} →{" "}
                        <span className="font-mono text-cooked">{sw.totalAffected}</span> impacted
                      </button>
                    ))}
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}
        </FramePanel>
      </Frame>
    </section>
  );
}
