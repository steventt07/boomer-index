import { CompanyLogo } from "@/components/company-logo";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { HEAT_LINKS } from "@/components/heat/head";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import { Composer } from "@/components/heat/roasts/composer";
import { CrowdMeter } from "@/components/heat/roasts/crowd-meter";
import { RoastFeed } from "@/components/heat/roasts/feed";
import { Dead, NotOpen, RoastShell } from "@/components/heat/roasts/page-shell";
import pagesCss from "@/components/heat/roasts/pages.css?url";
import { RoastCard } from "@/components/heat/roasts/roast-card";
import { useRoaster } from "@/hooks/use-roaster";
import { displayCompanyName } from "@/lib/company-display";
import { roastHead, signatureOf } from "@/lib/roast-seo";
import { ROAST_DISCLAIMER, STANCE_EXPLAINER, type Roast } from "@/lib/roasts";
import { getMyMarks, getRoast } from "@/lib/roasts.functions";
import { sanitizeText } from "@/lib/safe-text";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/roast/$id")({
  staticData: { sitemap: false },
  loader: async ({ params }) => {
    if (!UUID.test(params.id)) throw notFound();
    const data = await getRoast({ data: { id: params.id } });
    if (!data.enabled) return { enabled: false as const };
    if (!data.roast) throw notFound();
    return { enabled: true as const, roast: data.roast, replies: data.replies };
  },
  head: ({ loaderData }) => {
    const head = roastHead(loaderData?.enabled ? loaderData.roast : null);
    return {
      meta: head.meta,
      links: [...HEAT_LINKS, ...ROAST_LINKS, { rel: "stylesheet", href: pagesCss }, ...head.links],
    };
  },
  component: OneRoast,
  notFoundComponent: () => (
    <Dead
      title="This roast is gone"
      line="It may have been taken down, or it never existed."
      to="/roasts"
      back="See all roasts"
    />
  ),
});

function OneRoast() {
  const data = Route.useLoaderData();
  if (!data.enabled) return <NotOpen />;
  return (
    <RoastShell>
      <Thread key={data.roast.id} roast={data.roast} replies={data.replies} />
    </RoastShell>
  );
}

/** Lives inside the shell, so it can ask who is signed in. */
function Thread({ roast, replies }: { roast: Roast; replies: Roast[] }) {
  const router = useRouter();
  const { status, me } = useRoaster();
  const readMarks = useServerFn(getMyMarks);
  const ids = [roast, ...replies].map((r) => r.id).slice(0, 100);
  const { data: marks } = useQuery({
    queryKey: ["roast-marks", me?.handle ?? null, ids],
    queryFn: () => readMarks({ data: { roastIds: ids, domains: [] } }),
    enabled: status === "ready",
    retry: false,
  });
  const company = displayCompanyName(sanitizeText(roast.company.name, 80)) || roast.company.domain;

  return (
    <>
      <div className="bi-rp-part bi-rp-one">
        <div>
          <h1 className="sr-only">
            @{signatureOf(roast)} roasts {company}
          </h1>
          <p>
            <Link to="/roasts" className="bi-link bi-rp-tap">
              All roasts
            </Link>
          </p>
        </div>
        <div className="bi-rp-body">
          {roast.parentId && (
            <p>
              <Link to="/roast/$id" params={{ id: roast.parentId }} className="bi-link bi-rp-tap">
                This is a reply. Read the roast it answers.
              </Link>
            </p>
          )}
          <div className="bi-rp-lines">
            <RoastCard roast={roast} mine={marks?.reactions[roast.id] ?? []} linkCompany full />
          </div>
        </div>
        <div>
          <p className="bi-rp-note">{ROAST_DISCLAIMER}</p>
          <p className="bi-rp-note">{STANCE_EXPLAINER}</p>
          <p className="bi-rp-note">
            <Link to="/house-rules" className="bi-link bi-rp-tap">
              House rules
            </Link>
          </p>
        </div>
      </div>

      {!roast.parentId && (
        <section className="bi-rp-part" aria-labelledby="replies">
          <h2 id="replies" className="bi-display bi-rp-sub">
            Replies
          </h2>
          <div className="bi-rp-body">
            {replies.length ? (
              <ol className="bi-rp-lines">
                {replies.map((reply) => (
                  <li key={reply.id}>
                    <RoastCard roast={reply} mine={marks?.reactions[reply.id] ?? []} />
                  </li>
                ))}
              </ol>
            ) : (
              <p>No replies yet. Yours could be first.</p>
            )}
            <Composer
              company={roast.company}
              parentId={roast.id}
              onPosted={() => void router.invalidate()}
            />
          </div>
        </section>
      )}

      <section className="bi-rp-part" aria-labelledby="more">
        <h2 id="more" className="bi-display bi-rp-sub flex items-center gap-2">
          <CompanyLogo
            src={roast.company.logo}
            domain={roast.company.domain}
            name={company}
            size="sm"
          />
          <span>More about {company}</span>
        </h2>
        <div className="bi-rp-body">
          <p>
            <Link
              to="/c/$domain"
              params={{ domain: roast.company.domain }}
              className="bi-link bi-rp-tap"
            >
              See how cooked {company} is
            </Link>
          </p>
          <CrowdMeter company={roast.company} />
          <RoastFeed domain={roast.company.domain} without={roast.id} />
        </div>
      </section>
    </>
  );
}
