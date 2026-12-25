import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiPicks } from "@/components/heat/ai-picks";
import { aiPicksMarkdown, markdownPath, pageAt, sitemapMarkdown } from "@/lib/agent-pages";
import {
  AI_PICKS,
  answersOf,
  countPicks,
  pickName,
  placeLabel,
  topPicks,
  type PickTopic,
} from "@/lib/ai-picks";
import { PICKS_PAGE } from "@/lib/ai-picks-words";
import { displayDate } from "@/lib/display-date";
import { checkRoast } from "@/lib/roast-rules";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
  }: {
    to: string;
    params?: { domain: string };
    children: ReactNode;
  }) => <a href={to.replace("$domain", params?.domain ?? "")}>{children}</a>,
}));
vi.mock("@/components/heat/roasts/account", () => ({ AccountButton: () => null }));
afterEach(cleanup);

const topic = (id: string) => AI_PICKS.topics.find((t) => t.id === id)!;
const row = (id: string, name: string) => countPicks(topic(id)).find((r) => r.name === name)!;

describe("the saved answers", () => {
  it("are complete: ten topics, ten questions each, two answers from both assistants", () => {
    expect(AI_PICKS.topics).toHaveLength(10);
    for (const { questions } of AI_PICKS.topics) {
      expect(new Set(questions.map((q) => q.ask)).size).toBe(10);
      for (const { claude, chatgpt } of questions) {
        expect([claude.length, chatgpt.length]).toEqual([2, 2]);
        expect([...claude, ...chatgpt].every((picks) => /^\S.*\w.*[^\s.]$/.test(picks))).toBe(true);
      }
    }
    const total = AI_PICKS.topics.flatMap(answersOf).length;
    expect(PICKS_PAGE.title).toContain(`${total} times`);
    expect(PICKS_PAGE.note).toContain(`Asked on ${displayDate(AI_PICKS.askedOn)}.`);
  });

  it("come from questions that name no company, as the page says", () => {
    for (const t of AI_PICKS.topics) {
      const text = t.questions.map((q) => q.ask).join("\n");
      for (const { name } of countPicks(t)) {
        expect(new RegExp(`\\b${name.replace(/\W/g, "\\$&")}\\b`).test(text), name).toBe(false);
      }
    }
  });

  it("back up what we say about them elsewhere", () => {
    expect(row("appliances", "Best Buy")).toMatchObject({ listed: 40, first: 11 });
    expect(row("car-insurance", "Allstate")).toMatchObject({ listed: 3, best: 3 });
    expect(row("firewalls", "SonicWall")).toMatchObject({ listed: 5, best: 4 });
    expect(row("airlines", "United Airlines")).toMatchObject({ listed: 26, first: 0 });
    expect(row("banks", "Wells Fargo")).toMatchObject({ listed: 4, first: 0 });
    expect(row("customer-support", "Zammad")).toEqual({
      name: "Zammad",
      listed: 0,
      first: 0,
      best: null,
    });
    expect(topic("customer-support").neverNamed).toEqual(["Zammad"]);
  });
});

describe("counting", () => {
  it("joins spellings of one name and leaves different companies apart", () => {
    expect(["Ally Bank", " Ally", "Ally"].map(pickName)).toEqual(["Ally", "Ally", "Ally"]);
    expect(pickName("Lowe’s")).toBe("Lowe's");
    expect(pickName("USAA (if eligible)")).toBe("USAA");
    expect(pickName("Delta Air Lines (SkyMiles)")).toBe("Delta Air Lines");
    expect(pickName("Contentsquare (Heap)")).toBe("Heap");
    expect(pickName("Contentsquare")).toBe("Contentsquare");
    expect(pickName("Braintree")).toBe("Braintree");
  });

  it("leaves no company split over two rows", () => {
    // These share a first word and really are different.
    const different = ["Google", "Apple", "Shopify", "Bank", "Toast", "a"];
    for (const t of AI_PICKS.topics) {
      const starts = countPicks(t).map(({ name }) => name.split(" ")[0]!);
      const twice = starts.filter((s, i) => starts.indexOf(s) !== i && !different.includes(s));
      expect(twice, t.id).toEqual([]);
    }
  });

  it("counts a company once per answer, at its best place", () => {
    const small: PickTopic = {
      id: "t",
      title: "T",
      lookedFor: ["Never"],
      neverNamed: [],
      questions: [{ ask: "?", claude: ["Cisco, Sophos, Cisco Meraki"], chatgpt: ["Sophos"] }],
    };
    expect(countPicks(small)).toEqual([
      { name: "Sophos", listed: 2, first: 1, best: 1 },
      { name: "Cisco", listed: 1, first: 1, best: 1 },
      { name: "Never", listed: 0, first: 0, best: null },
    ]);
    expect(answersOf(small)).toHaveLength(2);
  });

  it("always shows the companies we looked for", () => {
    for (const t of AI_PICKS.topics) {
      expect(topPicks(t).map((r) => r.name)).toEqual(expect.arrayContaining(t.lookedFor));
    }
  });

  it("names places in plain words", () => {
    expect([1, 2, 3, 4, 5, null].map(placeLabel)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "5th",
      "Never picked",
    ]);
  });
});

describe("the page", () => {
  it("shows every question and every pick, and says what it is not", () => {
    const { container } = render(<AiPicks />);
    const text = container.textContent!;
    for (const t of AI_PICKS.topics) {
      const section = container.querySelector(`#${t.id}`)!;
      for (const { ask, claude, chatgpt } of t.questions) {
        for (const words of [ask, ...claude, ...chatgpt]) {
          expect(section.textContent).toContain(words);
        }
      }
    }
    expect(text).toContain("not part of any company’s score");
    expect(text).toContain("not advice");
    const ids = [...container.querySelectorAll("[id]")].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("links each topic, and each company we have a report on", () => {
    const { container } = render(<AiPicks />);
    for (const link of within(
      screen.getByRole("navigation", { name: "What we asked about" }),
    ).getAllByRole("link")) {
      expect(container.querySelector(link.getAttribute("href")!)).not.toBeNull();
    }
    const cars = within(container.querySelector<HTMLElement>("#car-insurance")!);
    expect(cars.getByRole("link", { name: "Allstate" }).getAttribute("href")).toBe(
      "/c/allstate.com",
    );
    expect(cars.queryByRole("link", { name: "Amica" })).toBeNull();
  });

  it("can be the receipt for a roast, topic by topic", () => {
    for (const { id } of AI_PICKS.topics) {
      const link = `https://boomerindex.com${PICKS_PAGE.path}#${id}`;
      const roast = {
        domain: "allstate.com",
        flair: "receipts",
        body: "Not in the top two.",
      } as const;
      expect(checkRoast({ ...roast, link })).toMatchObject({ ok: true, link });
    }
  });

  it("says when a company never came up", () => {
    render(<AiPicks />);
    expect(
      screen.getByText(/We looked for Zammad too\. No answer mentions it at all\./),
    ).toBeTruthy();
  });
});

describe("the plain-text version", () => {
  it("has the same picks at /ai-picks.md", () => {
    const page = pageAt("/ai-picks")!;
    expect(markdownPath(page)).toBe("/ai-picks.md");
    const text = aiPicksMarkdown();
    for (const t of AI_PICKS.topics) {
      for (const { ask, claude, chatgpt } of t.questions) {
        for (const words of [ask, ...claude, ...chatgpt]) expect(text).toContain(words);
      }
    }
    expect(text).toContain(
      "| [Best Buy](<https://boomerindex.com/c/bestbuy.com>) | 40 | 11 | 1st |",
    );
    expect(text).toContain("No answer mentions Zammad at all.");
    expect(sitemapMarkdown([])).toContain("/ai-picks.md");
  });
});
