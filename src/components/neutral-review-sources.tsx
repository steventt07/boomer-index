import { neutralReviewSources } from "@/lib/metric-evidence";
import type { Metric } from "@/lib/scoring";
import { hostLabel } from "@/lib/url-host";

export function NeutralReviewSources({ metric }: { metric: Metric }) {
  const sources = neutralReviewSources(metric);
  if (!sources.length) return null;
  return (
    <span className="mt-1 block break-words text-sm">
      Reviewed{" "}
      {sources.map((url, i) => (
        <span key={url}>
          {i > 0 && " · "}
          <a
            className="underline underline-offset-2"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {hostLabel(url)}
            <span className="sr-only"> (source {i + 1}, opens in a new tab)</span>
          </a>
        </span>
      ))}
    </span>
  );
}
