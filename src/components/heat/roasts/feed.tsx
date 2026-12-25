import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useRoaster } from "@/hooks/use-roaster";
import type { ReactionKind, RoastPage, RoastSort } from "@/lib/roasts";
import { getMyMarks } from "@/lib/roasts.functions";
import { feedOptions, openComposer } from "./feed-data";
import { RoastCard } from "./roast-card";

const SORTS: { id: RoastSort; label: string }[] = [
  { id: "hot", label: "Hot" },
  { id: "new", label: "New" },
];

function Skeleton() {
  return (
    <div className="bi-letters bi-letters-wait" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="bi-roast">
          <span />
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}

function Empty({ handle }: { handle?: string | undefined }) {
  if (handle) {
    return (
      <p className="bi-letters-empty bi-display">Nothing from {handle}. Restraint, or a day job.</p>
    );
  }
  return (
    <div className="bi-letters-empty">
      <p className="bi-display">Not one complaint. Suspicious.</p>
      <p>Somebody has to go first, and you look free.</p>
      <button type="button" className="bi-solid" onClick={() => openComposer({})}>
        Go first
      </button>
    </div>
  );
}

/** The letters themselves. `initial` is the first Hot page, when the server already read it. */
export function RoastFeed({
  domain,
  handle,
  without,
  first,
  initial,
}: {
  domain?: string;
  handle?: string;
  /** A roast that is already on the page. With nothing else to show, there is no feed. */
  without?: string;
  /** Show only this many until someone asks for more. */
  first?: number;
  initial?: RoastPage;
}) {
  const [sort, setSort] = useState<RoastSort>("hot");
  const [open, setOpen] = useState(first === undefined);
  const { me, status } = useRoaster();
  const feed = useInfiniteQuery({
    ...feedOptions({ sort, domain, handle }),
    ...(initial && sort === "hot"
      ? { initialData: { pages: [{ enabled: true, ...initial }], pageParams: [undefined] } }
      : {}),
  });

  const pages = useMemo(() => {
    // Hot moves while you read, so the same roast can turn up on two pages. Show it once.
    const seen = new Set(without ? [without] : []);
    return (feed.data?.pages ?? []).map((page) =>
      page.enabled ? page.roasts.filter((r) => !seen.has(r.id) && seen.add(r.id)) : [],
    );
  }, [feed.data, without]);
  const roasts = pages.flat();
  const shown = open ? roasts : roasts.slice(0, first);
  const folded = shown.length < roasts.length || (!open && feed.hasNextPage);

  const mine = useQueries({
    queries: pages.map((page) => {
      const roastIds = page.map((r) => r.id);
      return {
        queryKey: ["roasts", "marks", me?.handle, roastIds],
        queryFn: () => getMyMarks({ data: { roastIds, domains: [] } }),
        enabled: status === "ready" && roastIds.length > 0,
      };
    }),
    combine: (results): Record<string, ReactionKind[]> =>
      Object.assign({}, ...results.map((result) => result.data?.reactions)),
  });

  if (feed.data?.pages[0]?.enabled === false) return null;
  if (without && feed.data && roasts.length === 0 && !feed.hasNextPage) return null;
  return (
    <section className="bi-feed" aria-label="Roasts">
      <div className="bi-feed-sort" role="group" aria-label="Order">
        {SORTS.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={sort === id} onClick={() => setSort(id)}>
            {label}
          </button>
        ))}
      </div>
      {feed.isPending ? (
        <>
          <p className="sr-only" role="status">
            Loading roasts
          </p>
          <Skeleton />
        </>
      ) : !feed.data ? (
        <div className="bi-letters-empty">
          <p className="bi-display">The roasts didn’t load.</p>
          <button type="button" className="bi-solid" onClick={() => void feed.refetch()}>
            Try again
          </button>
        </div>
      ) : roasts.length === 0 ? (
        <Empty handle={handle} />
      ) : (
        <>
          <ol className="bi-letters" data-sort={sort}>
            {shown.map((roast) => (
              <li key={roast.id}>
                <RoastCard roast={roast} mine={mine[roast.id] ?? []} linkCompany={!domain} />
              </li>
            ))}
          </ol>
          <div className="bi-feed-more">
            {folded ? (
              <button type="button" className="bi-textbutton" onClick={() => setOpen(true)}>
                Show more roasts
              </button>
            ) : feed.hasNextPage ? (
              <button
                type="button"
                className="bi-textbutton"
                disabled={feed.isFetchingNextPage}
                onClick={() => void feed.fetchNextPage()}
              >
                {feed.isFetchingNextPage
                  ? "Loading"
                  : feed.isFetchNextPageError
                    ? "That didn’t load. Try again"
                    : "Load more"}
              </button>
            ) : (
              <p>That is all of them. Back to work.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
