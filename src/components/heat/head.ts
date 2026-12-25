import anybody from "./fonts/anybody.woff2?url";
import hanken from "./fonts/hanken-grotesk.woff2?url";
import heatCss from "./heat.css?url";

const font = (href: string) => ({
  rel: "preload",
  as: "font" as const,
  type: "font/woff2",
  href,
  crossOrigin: "anonymous" as const,
});

/** Styles and self-hosted fonts for the home and company pages. Other pages never load them. */
export const HEAT_LINKS = [font(anybody), font(hanken), { rel: "stylesheet", href: heatCss }];
