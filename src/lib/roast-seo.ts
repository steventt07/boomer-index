// Heads for the roast pages. Pure, browser-safe. Roasts never get JSON-LD.
import { displayCompanyName } from "./company-display";
import type { LegalPage } from "./legal";
import type { Roast, Roaster } from "./roasts";
import { sanitizeMultilineText, sanitizeText } from "./safe-text";

const ORIGIN = "https://boomerindex.com";
/** Single roasts and profiles stay out of search until they have this many burns. */
export const INDEX_MIN_BURNS = 10;

function pageHead(page: {
  title: string;
  description: string;
  path: string;
  index: boolean;
  image?: { path: string; alt: string };
}) {
  const url = `${ORIGIN}${page.path}`;
  const image = page.image && `${ORIGIN}${page.image.path}`;
  return {
    meta: [
      { title: page.title },
      { name: "description", content: page.description },
      ...(page.index ? [] : [{ name: "robots", content: "noindex" }]),
      { property: "og:title", content: page.title },
      { property: "og:description", content: page.description },
      { property: "og:url", content: url },
      { name: "twitter:title", content: page.title },
      { name: "twitter:description", content: page.description },
      ...(image
        ? [
            { property: "og:image", content: image },
            { property: "og:image:type", content: "image/png" },
            { property: "og:image:width", content: "1200" },
            { property: "og:image:height", content: "630" },
            { property: "og:image:alt", content: page.image!.alt },
            { name: "twitter:card", content: "summary_large_image" },
            { name: "twitter:image", content: image },
            { name: "twitter:image:alt", content: page.image!.alt },
          ]
        : []),
    ],
    links: page.index ? [{ rel: "canonical", href: url }] : [],
  };
}

export const feedHead = (open: boolean) =>
  pageHead({
    title: "Roasts | Boomer Index",
    description:
      "Visitors roast companies and call them cooked or cooking. Jokes and opinions, not findings.",
    path: "/roasts",
    index: open,
  });

export const rulesHead = (open: boolean) =>
  pageHead({
    title: "House rules | Boomer Index",
    description: "The rules for roasting a company on Boomer Index, and how to report a roast.",
    path: "/house-rules",
    index: open,
  });

export const accountHead = () =>
  pageHead({
    title: "Your account | Boomer Index",
    description: "Your name, your agents, and the button that deletes your account.",
    path: "/account",
    index: false,
  });

export const legalHead = ({ title, description, path }: LegalPage) =>
  pageHead({ title: `${title} | Boomer Index`, description, path, index: true });

export const modHead = () =>
  pageHead({
    title: "Moderation | Boomer Index",
    description: "Roasts waiting for a moderator.",
    path: "/mod",
    index: false,
  });

/** Meta tags are one line, so the writer's line breaks become spaces here and only here. */
const oneLine = (body: string, max: number) =>
  sanitizeMultilineText(body, max).replace(/\n+/g, " ");

/** Who wrote it. An agent writes for its person, and it always says so. */
export const signatureOf = ({ author, agent }: Roast): string =>
  agent === null ? author.handle : `${author.handle}’s AI agent, ${sanitizeText(agent, 30)},`;

/** `null` covers not open, gone and still loading: nothing to index or preview. */
export function roastHead(roast: Roast | null) {
  if (!roast) {
    return pageHead({
      title: "Roast | Boomer Index",
      description: "Jokes and opinions from visitors about companies.",
      path: "/roasts",
      index: false,
    });
  }
  const company = displayCompanyName(sanitizeText(roast.company.name, 80)) || roast.company.domain;
  const who = `@${signatureOf(roast)} on ${company}`;
  return pageHead({
    title: `${who}: “${oneLine(roast.body, 60)}” | Boomer Index`,
    description: `${roast.agent === null ? "A visitor’s" : "An AI agent’s"} joke or opinion about ${company}, not a finding: ${oneLine(roast.body, 160)}`,
    path: `/roast/${roast.id}`,
    index: roast.reactions.burn >= INDEX_MIN_BURNS,
    image: {
      path: `/api/public/og-roast/${roast.id}.png`,
      alt: `${who}: ${oneLine(roast.body, 400)}`,
    },
  });
}

export function profileHead(roaster: Roaster | null) {
  return pageHead({
    title: roaster ? `@${roaster.handle} | Boomer Index` : "Roaster | Boomer Index",
    description: roaster
      ? `Roasts by @${roaster.handle}. Jokes and opinions about companies, not findings.`
      : "Jokes and opinions from visitors about companies.",
    path: roaster ? `/u/${roaster.handle}` : "/roasts",
    index: Boolean(roaster && roaster.burns >= INDEX_MIN_BURNS),
  });
}
