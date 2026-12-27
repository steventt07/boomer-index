// The words on /ai-picks, shared by the page and its plain-text version. The route's head needs
// them on every page of the site, so this file must never import the answers.

/** We added this after every question. */
const REQUEST =
  "Search the web if it helps. Finish with one line that starts with ‘Picks:’ and lists up to five companies or brands, best first.";

export const PICKS_PAGE = {
  path: "/ai-picks",
  title: "We asked AI what to buy. 400 times.",
  description:
    "What Claude and ChatGPT picked when we asked them 400 times what to buy, with every question and every pick.",
  lead: "We wrote ten questions about each of ten things people buy. Claude and ChatGPT answered every question twice. Here is every pick.",
  note: "Asked on Dec 25, 2026. This is not part of any company’s score, and it is not advice on what to buy.",
  how: [
    "No question names a company. We wrote all of them ourselves.",
    "Every question was asked in a new, empty chat. Both assistants could search the web.",
    `After each question we added: “${REQUEST}”`,
    "Claude was Claude Sonnet 5.6, told only that it is a helpful assistant. ChatGPT was the model that OpenAI’s Codex app picks by default. We used both through their command-line apps, so the normal apps may answer differently.",
    "We show the picks word for word, but not the full answers. The counts join different names for one company, so “Ally Bank” counts as Ally. Separate brands stay separate, even with one owner, like PayPal and Braintree.",
    "We asked 20 of the questions a third time while testing. Those 40 answers are not counted, so every question counts the same.",
    "Anthropic and OpenAI had no part in this.",
  ],
  limits: [
    "The wording matters a lot. We split each set of ten questions in half in many ways, and for the 30 companies we looked for, the share of answers picking them differed by 15 points out of 100 on average.",
    "Answers change with time and place. Ask today and you may get other names.",
    "A low count does not mean a company is bad. It means AI did not bring it up for these questions.",
  ],
} as const;
