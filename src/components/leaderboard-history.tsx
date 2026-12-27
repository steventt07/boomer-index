import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getBiggestMovers, getCompositeHistory } from "@/lib/history.functions";
import {
  compositeHistoryModel,
  impactsLine,
  methodChangedRecently,
  moversPresentation,
  newestAnnotations,
} from "@/lib/leaderboard-history";
import { changeBadge } from "@/lib/history-chart";
import { displayDate } from "@/lib/display-date";
import { sanitizeText } from "@/lib/safe-text";
import { HistoryChangeBadges, HistoryLineChart } from "@/components/history-chart";
import { CompanyLogo } from "@/components/company-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Frame, FramePanel } from "@/components/ui/frame";
import {
  Timeline,
  TimelineContent,
  TimelineDate,
  TimelineHeader,
  TimelineIndicator,
  TimelineItem,
  TimelineSeparator,
  TimelineTitle,
} from "@/components/ui/timeline";

function useCompositeHistory() {
  const read = useServerFn(getCompositeHistory);
  return useQuery({
    queryKey: ["history-composite"],
    queryFn: () => read(),
    staleTime: 60_000,
    retry: false,
  });
}

export function CompositeHistory() {
  const { data, isError } = useCompositeHistory();
  if (isError || !data) return null;
  const model = compositeHistoryModel(data.series, data.annotations);
  if (!model?.chart) return null;
  const allBadge = changeBadge(model.changes.all?.delta ?? null);
  return (
    <section
      id="index"
      aria-labelledby="composite-title"
      className="mt-14 min-w-0 scroll-mt-28 md:scroll-mt-24"
    >
      <Frame>
        <FramePanel className="paper-sheet p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 id="composite-title" className="font-display text-2xl font-bold sm:text-3xl">
                Index over time
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Boomer Index (average raw weighted score of all scored companies)
              </p>
              <p className="mt-1 font-mono text-xs text-muted-foreground">
                All companies ·{" "}
                <time dateTime={model.latest.date}>{displayDate(model.latest.date)}</time>
              </p>
            </div>
            <p
              aria-label={`Current Boomer Index: ${model.latest.average.toFixed(1)}`}
              className="font-display text-4xl font-black tracking-[-0.02em] tabular-nums [text-shadow:0_1px_0_var(--paper-edge)] sm:text-5xl"
            >
              {model.latest.average.toFixed(1)}
            </p>
          </div>
          <div className="mt-5">
            <HistoryChangeBadges changes={model.changes} />
          </div>
          <HistoryLineChart
            chart={model.chart}
            ariaLabel={`Boomer Index history. Latest average ${model.latest.average.toFixed(1)} out of 100 on ${model.latest.date}. All change: ${allBadge.title}.`}
          />
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            n = {model.latest.n} companies scored today; the average also moves when new companies
            are added.
          </p>
          {model.started && (
            <p className="mt-2 font-mono text-xs text-muted-foreground">
              History started {displayDate(model.started)}.
            </p>
          )}
        </FramePanel>
      </Frame>
    </section>
  );
}

/**
 * A new scoring method moves every number at once. For a month after one, "biggest movers" would
 * mostly show the rules changing, not the companies, so the list stays hidden.
 */
export function BiggestMovers(props: { onSelect: (domain: string) => void; loading: boolean }) {
  return methodChangedRecently(Date.now()) ? null : <MoversList {...props} />;
}

function MoversList({
  onSelect,
  loading,
}: {
  onSelect: (domain: string) => void;
  loading: boolean;
}) {
  const read = useServerFn(getBiggestMovers);
  const { data, isError } = useQuery({
    queryKey: ["history-movers"],
    queryFn: () => read(),
    staleTime: 60_000,
    retry: false,
  });
  if (isError || !data) return null;
  const { items, emptyMessage } = moversPresentation(data.movers);
  return (
    <section aria-labelledby="movers-title" className="mt-6 min-w-0">
      <h2 id="movers-title" className="font-display text-xl font-bold">
        Biggest movers (7d)
      </h2>
      <p className="mt-1 font-mono text-xs text-muted-foreground">All companies</p>
      {emptyMessage ? (
        <p className="mt-3 text-sm text-muted-foreground">{emptyMessage}</p>
      ) : (
        <ul className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((mover) => {
            const badge = changeBadge(mover.delta);
            const safeMoverName = sanitizeText(mover.name, 120);
            return (
              <li key={mover.domain} className="min-w-0">
                <Button
                  type="button"
                  variant="outline"
                  disabled={loading}
                  onClick={() => onSelect(mover.domain)}
                  aria-label={`${safeMoverName}, ${badge.title}. Open saved breakdown.`}
                  className="paper-clipping grid h-full min-h-[116px] w-full grid-cols-1 justify-items-start gap-2 rounded-sm whitespace-normal px-3 py-3 text-left transition hover:border-foreground/45"
                >
                  <span className="flex w-full min-w-0 items-center gap-2">
                    <CompanyLogo
                      src={mover.logo}
                      domain={mover.domain}
                      name={safeMoverName}
                      size="sm"
                    />
                    <span className="min-w-0 break-words font-semibold leading-tight">
                      {safeMoverName}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-1 font-mono text-[10px] text-muted-foreground">
                    <time dateTime={mover.from}>{displayDate(mover.from)}</time>
                    <span>→</span>
                    <time dateTime={mover.to}>{displayDate(mover.to)}</time>
                  </span>
                  <span className="flex w-full flex-wrap items-center gap-2">
                    <span
                      title={badge.title}
                      className={`font-mono text-sm font-semibold tabular-nums ${badge.colorClass}`}
                    >
                      {badge.text}
                    </span>
                    {mover.methodChange && (
                      <Badge
                        variant="outline"
                        size="xs"
                        title="This move comes from a methodology update, not new signals."
                      >
                        method change
                      </Badge>
                    )}
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function MethodologyChangelog() {
  const { data, isError } = useCompositeHistory();
  if (isError || !data?.annotations.length) return null;
  const annotations = newestAnnotations(data.annotations);
  return (
    <details className="paper-sheet mt-10 rounded-sm p-4 sm:p-5">
      <summary className="cursor-pointer font-display text-lg font-bold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
        How the score has changed
      </summary>
      <Timeline defaultValue={annotations.length} orientation="vertical" className="mt-4">
        {annotations.map((annotation, idx) => {
          const impacts = impactsLine(annotation.impacts);
          return (
            <TimelineItem key={annotation.key} step={idx + 1}>
              <TimelineHeader>
                <TimelineSeparator />
                <TimelineIndicator />
                <TimelineDate asChild>
                  <time
                    dateTime={annotation.effectiveAt}
                    className="font-mono text-xs text-muted-foreground"
                  >
                    {displayDate(annotation.effectiveAt)}
                  </time>
                </TimelineDate>
                <TimelineTitle className="mt-1 text-sm font-semibold">
                  {sanitizeText(annotation.title, 160)}
                </TimelineTitle>
              </TimelineHeader>
              <TimelineContent>
                <p className="mt-1 break-words text-sm leading-relaxed text-muted-foreground">
                  {sanitizeText(annotation.description, 400)}
                </p>
                {impacts && (
                  <p className="mt-2 break-words font-mono text-xs leading-relaxed text-muted-foreground">
                    {sanitizeText(impacts, 400)}
                  </p>
                )}
              </TimelineContent>
            </TimelineItem>
          );
        })}
      </Timeline>
    </details>
  );
}

export function BoardHistory(props: { onSelect: (domain: string) => void; loading: boolean }) {
  return (
    <>
      <CompositeHistory />
      <BiggestMovers {...props} />
      <MethodologyChangelog />
    </>
  );
}
