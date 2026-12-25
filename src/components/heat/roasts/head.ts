import accountCss from "./account.css?url";
import roastsCss from "./roasts.css?url";

/** Styles for roasts and the account button. Load them after HEAT_LINKS on any page with the header. */
export const ROAST_LINKS = [
  { rel: "stylesheet", href: roastsCss },
  { rel: "stylesheet", href: accountCss },
];
