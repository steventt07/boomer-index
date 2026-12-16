import { ShieldAlert, ExternalLink } from "lucide-react";
import { dedupeSourceUrls } from "@/lib/canonical-url";
import { displayDate } from "@/lib/display-date";
import type { Watch } from "@/lib/incident-watch";
import { sanitizeText } from "@/lib/safe-text";

const labels = {
  urgent: "Active critical incident",
  review: "Incident reports to review",
  none: "No open incident alerts in the records checked",
  unknown: "Incident coverage unavailable",
};

export function IncidentWatch({ watch }: { watch: Watch }) {
  const urgent = watch.level === "urgent";
  const first = watch.incidents[0];
  const summary = (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
      <strong>{labels[watch.level]}</strong>
      <span className="text-xs text-muted-foreground">Checked {displayDate(watch.asOf)}</span>
      {watch.stale && <span className="text-xs font-medium">Evidence needs an update</span>}
    </div>
  );
  if (!first)
    return <div className="mt-4 border-t border-border pt-3 text-muted-foreground">{summary}</div>;
  return (
    <section
      aria-label="Incident status"
      className={
        urgent
          ? "mt-4 rounded-xl border border-cooked/50 bg-cooked/10 p-4"
          : "mt-4 rounded-xl border border-border bg-background/60 p-4"
      }
    >
      <div
        role={urgent ? "alert" : "status"}
        className={urgent ? "text-cooked" : "text-foreground"}
      >
        {summary}
      </div>
      {urgent && (
        <p className="mt-1 break-words text-sm">
          Direct impact on {sanitizeText(first.service, 160)} was confirmed. Check the latest notice
          before proceeding.
        </p>
      )}
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer font-medium underline-offset-4 hover:underline">
          View {watch.incidents.length} {watch.incidents.length === 1 ? "record" : "records"} and
          sources
        </summary>
        <ul className="mt-2 divide-y divide-border">
          {watch.incidents.map((e) => (
            <li className="space-y-1 py-3" key={e.id}>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <strong className="break-all">{sanitizeText(e.service, 160)}</strong>
                <span className="capitalize">
                  {sanitizeText(e.finding, 80)} ·{" "}
                  {e.role === "unclear" ? "scope unclear" : sanitizeText(e.role, 80)} ·{" "}
                  {e.impact ? sanitizeText(e.impact, 80) : "impact unknown"}
                </span>
              </div>
              {e.headline && <p className="break-words">{sanitizeText(e.headline, 400)}</p>}
              <div className="text-muted-foreground">
                {e.status === "unknown"
                  ? "Recovery status unknown"
                  : `Status ${sanitizeText(e.status, 80)}`}{" "}
                · {e.occurredOn ? "Occurred " + displayDate(e.occurredOn) : "Event date unknown"} ·
                Updated {displayDate(e.reviewedOn)}
              </div>
              <div className="flex flex-wrap gap-x-3">
                {dedupeSourceUrls(e.sources).map((url, i) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-8 items-center gap-1 font-medium underline underline-offset-2"
                  >
                    {e.basis === "catalog"
                      ? "HIBP"
                      : e.basis === "filing"
                        ? "SEC filing"
                        : "Source " + (i + 1)}
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </a>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
