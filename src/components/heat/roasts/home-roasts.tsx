import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ROAST_DISCLAIMER, type Gated, type Grill, type RoastPage } from "@/lib/roasts";
import { Composer } from "./composer";
import { RoastFeed } from "./feed";
import { feedOptions, grillOptions } from "./feed-data";
import { GrillRail } from "./grill";

/** The roast part of the home page. Nothing at all until roasts are switched on. */
export function HomeRoasts({
  initial,
}: {
  initial?: { feed: Gated<RoastPage>; grill: Gated<Grill> };
}) {
  // The same reads as the parts below, already filled in by the page.
  const { data, isError, refetch } = useInfiniteQuery({
    ...feedOptions({ sort: "hot" }),
    retry: 1,
    ...(initial ? { initialData: { pages: [initial.feed], pageParams: [undefined] } } : {}),
  });
  useQuery({
    ...grillOptions(),
    ...(initial ? { initialData: initial.grill } : {}),
    enabled: !!data?.pages[0]?.enabled,
  });
  if (isError)
    return (
      <button type="button" className="bi-textbutton" onClick={() => void refetch()}>
        Retry company letters
      </button>
    );
  if (!data?.pages[0]?.enabled) return null;
  return (
    <section id="roasts" className="bi-roasts bi-roasts-home" aria-labelledby="roasts-title">
      <div className="bi-roasts-head">
        <h2 id="roasts-title" className="bi-display">
          Letters to companies
        </h2>
        <p>
          From people who should be working.{" "}
          <span>Cooking is the opposite of cooked: doing great.</span>
        </p>
      </div>
      <div>
        <Composer />
        <p className="bi-roasts-agent">
          Too busy?{" "}
          <Link to="/agents" className="bi-link">
            Send your AI agent instead
          </Link>
        </p>
      </div>
      <GrillRail />
      <div className="bi-roasts-main">
        <RoastFeed />
        <p className="bi-roasts-small">{ROAST_DISCLAIMER}</p>
      </div>
    </section>
  );
}
