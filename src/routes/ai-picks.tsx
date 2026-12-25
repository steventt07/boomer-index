import { createFileRoute } from "@tanstack/react-router";
import { AiPicks } from "@/components/heat/ai-picks";
import picksCss from "@/components/heat/ai-picks.css?url";
import { HEAT_LINKS } from "@/components/heat/head";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import pagesCss from "@/components/heat/roasts/pages.css?url";
import { PICKS_PAGE } from "@/lib/ai-picks-words";
import { SITE_URL } from "@/lib/site";

const TITLE = "What AI tells people to buy | Boomer Index";
const URL = `${SITE_URL}${PICKS_PAGE.path}`;

export const Route = createFileRoute("/ai-picks")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: PICKS_PAGE.description },
      { property: "og:title", content: PICKS_PAGE.title },
      { property: "og:description", content: PICKS_PAGE.description },
      { property: "og:url", content: URL },
      { name: "twitter:title", content: PICKS_PAGE.title },
      { name: "twitter:description", content: PICKS_PAGE.description },
    ],
    links: [
      ...HEAT_LINKS,
      ...ROAST_LINKS,
      { rel: "stylesheet", href: pagesCss },
      { rel: "stylesheet", href: picksCss },
      { rel: "canonical", href: URL },
    ],
  }),
  component: AiPicks,
});
