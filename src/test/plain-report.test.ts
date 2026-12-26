import { describe, expect, it } from "vitest";
import {
  AGENCY_DATE_NOTE,
  mentionsAgencyDate,
  mismatchNote,
  plainAnswers,
  plainFacts,
  plainWhy,
  rankLine,
  reviewHeadline,
  reviewLine,
  waitingFor,
} from "@/lib/plain-report";
import { assessReviewPending, type ReviewPendingAssessment } from "@/lib/review-pending";
import {
  WEIGHTS,
  type BoomerResult,
  type Metric,
  type MetricKey,
  type Signal,
} from "@/lib/scoring";

const metric = (key: MetricKey, score: number | null, extra: Partial<Metric> = {}): Metric => ({
  key,
  name: key,
  baseWeight: key === "toolTiers" ? 0 : WEIGHTS[key],
  usedWeight: key === "toolTiers" ? 0 : WEIGHTS[key],
  score,
  noData: score === null,
  explanation: "",
  signals: [],
  ...extra,
});
const signal = (text: string, sourceUrl = "https://acme.example/page"): Signal => ({
  text,
  sourceUrl,
});
const report = (metrics: Metric[], extra: Partial<BoomerResult> = {}): BoomerResult => ({
  company: { name: "Acme", domain: "acme.example", logo: null },
  industry: null,
  score: 30,
  rankPool: { size: 582, methodVersion: "v10.10" },
  incomplete: false,
  metrics,
  missingMetrics: [],
  researchedAt: "2026-12-21T00:00:00Z",
  cached: true,
  ...extra,
});
const DONE: ReviewPendingAssessment = { pending: false, reasons: [], details: [] };
const shipping = (status: "found" | "unknown", points: number): Partial<Metric> => ({
  breakdown: [
    { label: "Shipping acceleration", points, maxPoints: 100, summary: "", status },
    { label: "Pre-AI vs post-AI", points: 85, maxPoints: 100, summary: "", status: "found" },
  ],
});
const text = (facts: ReturnType<typeof plainFacts>) =>
  facts.map((f) => f.before + f.proof + f.after).join(" ");

describe("rank line", () => {
  const at = (score: number | null, extra: Partial<BoomerResult> = {}) =>
    rankLine(report([], { score, ...extra }));

  it("is right at both ends and in the middle", () => {
    expect(at(0)).toBe("One of the freshest companies we’ve scored.");
    expect(at(1)).toBe("Fresher than about 99% of the companies we’ve scored.");
    expect(at(49)).toBe("Fresher than about 51% of the companies we’ve scored.");
    expect(at(50)).toBe("Right in the middle of the companies we’ve scored.");
    expect(at(51)).toBe("More cooked than about 51% of the companies we’ve scored.");
    expect(at(99)).toBe("More cooked than about 99% of the companies we’ve scored.");
    expect(at(100)).toBe("One of the most cooked companies we’ve scored.");
  });

  it("never claims a rank for a score that was not ranked", () => {
    const { rankPool: _, ...older } = report([], { score: 9 });
    expect(rankLine(older)).toMatch(/older method/);
    expect(at(null, { incomplete: true })).toBeNull();
  });
});

describe("the two answers", () => {
  const good = [
    metric("rateOfChange", 48, shipping("found", 10)),
    metric("agentic", 14),
    metric("security", 4),
    metric("hygiene", 21),
    metric("vulnerabilities", 0),
  ];

  it("uses words, never a second number", () => {
    const answers = plainAnswers(report(good), DONE);
    expect(answers.map((a) => a.words)).toEqual(["Mostly yes", "Mostly yes"]);
    for (const answer of answers) expect(answer.words + (answer.note ?? "")).not.toMatch(/\d/);
  });

  it("groups by the site's own weights", () => {
    // A security score of 60 and hygiene of 0 give 43.6 at a 40 to 15 ratio.
    const [, safety] = plainAnswers(report([metric("security", 60), metric("hygiene", 0)]), DONE);
    expect(safety.level).toBe("mixed");
    const [, worse] = plainAnswers(report([metric("security", 70), metric("hygiene", 0)]), DONE);
    expect(worse.level).toBe("bad");
  });

  it("limits the effect of a small fix sample on the safety answer for reports with an AI metric", () => {
    const controls = [
      metric("security", 20),
      metric("vulnerabilities", 100, { usedWeight: WEIGHTS.vulnerabilities / 5 }),
    ];
    expect(plainAnswers(report([...controls, metric("aiNative", null)]), DONE)[1].level).toBe(
      "good",
    );
    expect(plainAnswers(report(controls), DONE)[1].level).toBe("mixed");
  });

  it("does not read a stand-in number as evidence", () => {
    const unread = metric("rateOfChange", 93, shipping("unknown", 100));
    const [only] = plainAnswers(report([unread, metric("security", 4)]), DONE);
    expect(only.words).toBe("Couldn’t check");
    const [ai] = plainAnswers(report([unread, metric("agentic", 53)]), DONE);
    expect(ai.words).toBe("Partly");
    expect(ai.note).toMatch(/couldn’t check how often/);
    const blank = metric("agentic", 100, {
      breakdown: ["Public API", "MCP server"].map((label) => ({
        label,
        points: 30,
        maxPoints: 30,
        summary: "",
        status: "unknown" as const,
      })),
    });
    expect(plainAnswers(report([blank]), DONE)[0].level).toBe("unknown");
  });

  it("never calls a company behind on AI when we could not see how often it ships", () => {
    const at = (known: "found" | "unknown") =>
      plainAnswers(
        report([metric("rateOfChange", 93, shipping(known, 100)), metric("agentic", 90)]),
        DONE,
      );
    expect(at("found")[0].words).toBe("Few signs yet");
    expect(at("unknown")[0].words).toBe("Couldn’t check");
    expect(at("unknown")[0].note).toMatch(/not proof/);
    expect(mismatchNote(30, at("unknown"))).not.toMatch(/few AI signs/);
  });

  it("says it couldn't check security when security itself has no score", () => {
    const [, safety] = plainAnswers(
      report([metric("security", null), metric("hygiene", 10)]),
      DONE,
    );
    expect(safety.words).toBe("Couldn’t check");
  });

  it("holds the security answer back while reports are being checked", () => {
    const [ai, safety] = plainAnswers(report(good), { pending: true });
    expect(ai.words).toBe("Mostly yes");
    expect(safety.words).toBe("Still checking");
    expect(safety.note).toBe("The checks we finished look good so far.");
  });

  it("explains answers that seem to disagree with the score", () => {
    const weakAi = plainAnswers(report([metric("agentic", 90), metric("security", 10)]), DONE);
    expect(mismatchNote(32, weakAi)).toMatch(/place in line/);
    expect(mismatchNote(80, weakAi)).toMatch(/still high/);
    expect(mismatchNote(50, weakAi)).toBeNull();
    expect(mismatchNote(1, plainAnswers(report(good), DONE))).toBeNull();
    expect(mismatchNote(null, weakAi)).toBeNull();
  });
});

describe("reasons", () => {
  it("builds sentences only from saved signals, each with its own source", () => {
    const facts = plainFacts(
      report([
        metric("rateOfChange", 48, {
          signals: [
            signal("Dated releases: 24 in the last 90 days vs 8 in the 90 days before"),
            signal("Founded 1998 (pre-AI)", "https://acme.example/about"),
          ],
        }),
      ]),
      "rateOfChange",
    );
    expect(text(facts)).toBe(
      "It posted dated updates on 24 days in 90 days, up from 8 before that. It was founded in 1998, before the AI boom, and our score counts that.",
    );
    expect(facts[1]!.url).toBe("https://acme.example/about");
  });

  it("says nothing at all about news, disclosed incidents and suppliers", () => {
    const risky = [
      "News: Acme hacked by a gang, 2.8GB allegedly stolen (2022-09-05)",
      "News: Hackers claim Acme breach (2026-11-01) · 3 sources",
      "Disclosed incident (2025-08-31): Acme warned users after a data breach",
      "Sub-processor hack (critical): Other Co (2026-11-27) — confirmed an incident",
      "SEC filing 8-K/A (2025-06-20): Item 1.05 material cybersecurity incident · amendment",
      "Something new we have never seen",
    ].map((line) => signal(line));
    expect(plainFacts(report([metric("security", 40, { signals: risky })]), "security")).toEqual(
      [],
    );
  });

  it("drops a claim that its own source contradicts", () => {
    const missing = "No public bug bounty or disclosure program found";
    const at = (url: string) =>
      plainFacts(report([metric("security", 35, { signals: [signal(missing, url)] })]), "security");
    expect(at("https://acme.example/legal/responsible-disclosure-policy")).toEqual([]);
    expect(text(at("https://acme.example/privacy"))).toMatch(/no public program/);
  });

  it("ignores signals without a safe link", () => {
    const facts = plainFacts(
      report([
        metric("security", 5, { signals: [signal("FedRAMP Authorized", "javascript:alert(1)")] }),
      ]),
      "security",
    );
    expect(facts).toEqual([]);
  });

  it("takes one from each question, weak ones first when the score is high", () => {
    const metrics = [
      metric("agentic", 90, {
        signals: [
          signal("Is Agentic (Vercel/Ora · acme.example): 5/100 (Agents are likely to struggle)"),
        ],
      }),
      metric("security", 35, {
        signals: [
          signal("Verified bug bounty program (Disclose.io)"),
          signal("SEC filing 8-K (2025-05-14): Item 1.05 material cybersecurity incident"),
        ],
      }),
    ];
    expect(text(plainWhy(report(metrics, { score: 80 }), 2))).toBe(
      "An outside test says AI helpers are likely to struggle with its site. It told the US markets regulator about a serious cyber incident in May 2025.",
    );
    expect(text(plainWhy(report(metrics, { score: 10 }), 2))).toMatch(/rewards people/);
  });
});

describe("reports still being checked", () => {
  const kev = "https://www.cisa.gov/known-exploited-vulnerabilities-catalog";
  const cisco = report([
    metric("security", 4, {
      signals: [
        signal(
          "News: Acme suffers data breach, files allegedly stolen (2026-08-05)",
          "https://news.example/a",
        ),
        signal(
          "Disclosed incident (2026-05-24): Acme confirmed a data breach",
          "https://acme.example/b",
        ),
      ],
    }),
    metric("vulnerabilities", 0, {
      signals: [
        signal("CISA KEV: 38 CVEs past CISA due date; 4 have a dated vendor fix, 34 do not", kev),
      ],
    }),
  ]);
  const review = assessReviewPending(cisco, Date.parse("2026-12-21"));

  it("counts them in the headline and has a line for what happens next", () => {
    expect(review.pending).toBe(true);
    expect(reviewHeadline(review)).toBe("Still checking 2 reports");
    expect(reviewHeadline({ details: review.details.filter((d) => d.kind === "kev") })).toBe(
      "Still checking 38 security holes",
    );
    expect(reviewLine(review)).toBe("The score may move once they are checked.");
    const one = {
      details: [{ kind: "report" as const, text: "1 reported incident", sources: [] }],
    };
    expect(reviewLine(one)).toBe("The score may move once it is checked.");
  });

  it("quotes headlines word for word and calls nothing a fact", () => {
    const [reports] = waitingFor(cisco, review);
    expect(reports!.text).toMatch(/possible security problem.*as reports, not facts/);
    expect(reports!.sources).toContainEqual({
      url: "https://news.example/a",
      label: "“Acme suffers data breach, files allegedly stolen” (news.example)",
    });
    expect(reports!.sources.map((s) => s.label)).toContain("A page on acme.example");
  });

  it("says so when there are more reports than links", () => {
    const many = {
      ...review,
      details: [
        {
          kind: "report" as const,
          text: "8 reported incidents",
          sources: ["https://news.example/a"],
        },
      ],
    };
    expect(waitingFor(cisco, many)[0]!.text).toMatch(/Links to 1 of them are below\.$/);
  });

  it("never says or hints that the company missed a deadline", () => {
    const words = waitingFor(cisco, review)
      .map((item) => item.text)
      .join(" ");
    expect(words).toMatch(/38 security holes .* found a dated fix for 4 so far/);
    expect(words).not.toMatch(/due|deadline|overdue|late|missed|past /i);
    expect(mentionsAgencyDate(cisco)).toBe(true);
    expect(AGENCY_DATE_NOTE).toMatch(/not a deadline for this company/);
  });
});

it("attributes AI evidence by source and avoids inferring adoption from an API alone", () => {
  const unknown = report([metric("aiNative", null), metric("agentic", 0)]);
  expect(plainAnswers(unknown, DONE)[0].level).toBe("unknown");
  const known = report([
    metric("aiNative", 10, {
      aiNative: {
        reviewedOn: "2026-12-26",
        modelCredit: 40,
        productCredit: 75,
        deploymentChecks: 4,
        credit: 79.166667,
      },
      signals: [
        { ...signal("Account", "https://acme.example/engineering"), aiEvidence: "deployment" },
        { ...signal("Use", "https://customer.example/work"), aiEvidence: "product" },
        { ...signal("Model", "https://epoch.ai/eci"), aiEvidence: "model" },
      ],
    }),
  ]);
  expect(plainFacts(known, "aiNative")).toMatchObject([
    { proof: "product results", url: "https://customer.example/work" },
    { proof: "4 of the 6 practices", url: "https://acme.example/engineering" },
  ]);
});
