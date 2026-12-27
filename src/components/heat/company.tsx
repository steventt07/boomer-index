import { aiReviewedOn, evidenceCoverage } from "@/lib/metric-evidence";
import { NeutralReviewSources } from "@/components/neutral-review-sources";
import { scoreBasis } from "@/lib/ranking";
import { reportWarning } from "@/lib/score-display";
import { CURRENT_METHOD_SHORT } from "@/lib/history";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { displayCompanyName } from "@/lib/company-display";
import type { CompanyRoastData } from "@/lib/company-page.functions";
import { displayDate } from "@/lib/display-date";
import { heroVars, largeArt, LEVELS, levelFor, numberWidthEm } from "@/lib/heat";
import { COOKED_EXPLAINER } from "@/lib/levels";
import {
  AGENCY_DATE_NOTE,
  ANSWER_GROUPS,
  mentionsAgencyDate,
  METRIC_QUESTIONS,
  mismatchNote,
  plainAnswers,
  plainFacts,
  plainWhy,
  rankLine,
  reviewHeadline,
  reviewLine,
  waitingFor,
  type AnswerId,
  type PlainFact,
} from "@/lib/plain-report";
import {
  assessReviewPending,
  assessThinEvidence,
  type ReviewPendingAssessment,
} from "@/lib/review-pending";
import { sanitizeText } from "@/lib/safe-text";
import type { BoomerResult } from "@/lib/scoring";
import { Ambient } from "./ambient";
import { HeatLogo, SiteHeader } from "./parts";
import { CompanyRoasts } from "./roasts/company-roasts";
import { CARD, drawShareCard } from "./share-card";

const nameOf = (result: BoomerResult) =>
  displayCompanyName(sanitizeText(result.company.name, 120)) || result.company.domain;

function Proof({ url, children }: { url: string; children: ReactNode }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="bi-link">
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function Fact({ fact }: { fact: PlainFact }) {
  return (
    <>
      {fact.before}
      <Proof url={fact.url}>{fact.proof}</Proof>
      {fact.after}{" "}
    </>
  );
}

function Hero({ result, review }: { result: BoomerResult; review: ReviewPendingAssessment }) {
  const score = result.incomplete ? null : result.score;
  const level = score === null ? null : levelFor(score);
  const thin = assessThinEvidence(result);
  const coverage = evidenceCoverage(result.metrics);
  const ranked = scoreBasis(result) === "percentile";
  const checked = displayDate(result.researchedAt);
  const warning = reportWarning(result, review.pending);
  const answers = plainAnswers(result, review);
  // Pages with reports still being checked have more to say up top, so they get two reasons.
  const why = plainWhy(result, review.pending ? 2 : 3);
  const mismatch = ranked ? mismatchNote(score, answers) : null;
  const rank = rankLine(result);
  const name = nameOf(result);
  return (
    <div
      className="bi-hero"
      data-level={level?.id ?? "none"}
      data-thin={thin.thin && level ? "" : undefined}
      data-checking={review.pending ? "" : undefined}
      style={level ? heroVars(level.id) : undefined}
    >
      <SiteHeader>
        <Link to="/" className="bi-textbutton bi-wide-only">
          All companies
        </Link>
      </SiteHeader>
      <div
        className="bi-hero-grid"
        style={
          score === null ? undefined : ({ "--em": numberWidthEm(score) } as React.CSSProperties)
        }
      >
        <h1 className="bi-hero-name">
          <HeatLogo
            src={result.company.logo}
            domain={result.company.domain}
            name={name}
            score={score}
            eager
          />
          {name}
        </h1>
        {score !== null && level ? (
          <>
            <p className="bi-score bi-display">
              <span className="bi-number">
                {score}
                {ranked ? "%" : ""}
              </span>{" "}
              <span className="bi-cooked">{ranked ? "cooked" : "raw points"}</span>
            </p>
            <div
              className="bi-art"
              aria-hidden="true"
              style={
                {
                  "--art-l": `url(${largeArt(level, "light")})`,
                  "--art-d": `url(${largeArt(level, "dark")})`,
                } as React.CSSProperties
              }
            >
              {!warning && !thin.thin && <Ambient kind={level.id} className="bi-art-heat" />}
            </div>
          </>
        ) : (
          <p className="bi-score bi-noscore bi-display">
            No score <span>yet</span>
          </p>
        )}
        <div className="bi-verdict">
          {score === null ? (
            <p>
              We found too few public facts about its security. Not fresh, not cooked. Just not
              checked.
            </p>
          ) : (
            <>
              <p className="bi-verdict-level bi-display">
                {/* The level name stays off until every report is checked. */}
                {review.pending ? (
                  <a href="#waiting">{reviewHeadline(review)}</a>
                ) : (
                  (warning ?? level!.name)
                )}
              </p>
              <p>
                {rank}
                {review.pending && ` ${reviewLine(review)}`}
                {thin.thin &&
                  ` We could only check ${thin.scoredMetrics} of ${thin.totalMetrics} areas, so treat this as a first guess.`}
              </p>
              <p className="bi-report-meta">
                {ranked && result.rankPool && (
                  <>
                    Percentile among {result.rankPool.size.toLocaleString("en-US")} companies scored
                    with {CURRENT_METHOD_SHORT}
                    {result.rankPool.totalRanks
                      ? ` across ${result.rankPool.totalRanks} distinct ${result.rankPool.totalRanks === 1 ? "rank" : "ranks"}`
                      : ""}
                    .{" "}
                  </>
                )}
                {checked && (
                  <>
                    Checked <time dateTime={result.researchedAt}>{checked}</time> UTC.{" "}
                  </>
                )}
                {result.rescoredAt && (
                  <>
                    Rescored{" "}
                    <time dateTime={result.rescoredAt}>{displayDate(result.rescoredAt)}</time>{" "}
                    UTC.{" "}
                  </>
                )}
                {coverage.observed} observed · {coverage.assumed} based on defaults ·{" "}
                {coverage.unavailable} unavailable.{" "}
                <a className="bi-link" href="/#methodology">
                  How this score works
                </a>
              </p>
            </>
          )}
        </div>
        {why.length > 0 && (
          <section className="bi-why" aria-labelledby="why">
            <h2 id="why">Why?</h2>
            <p>
              {why.map((fact) => (
                <Fact key={fact.metric + fact.proof} fact={fact} />
              ))}
            </p>
          </section>
        )}
        <dl className="bi-answers">
          {answers.map((answer) => (
            <div key={answer.id}>
              <dt>{answer.question}</dt>
              <dd>
                <span className="bi-display">{answer.words}</span>
                {answer.note && <small>{answer.note}</small>}
              </dd>
            </div>
          ))}
        </dl>
        {mismatch && <p className="bi-mismatch">{mismatch}</p>}
      </div>
    </div>
  );
}

function StillChecking({
  result,
  review,
}: {
  result: BoomerResult;
  review: ReviewPendingAssessment;
}) {
  const waiting = waitingFor(result, review);
  if (!waiting.length) return null;
  return (
    <section id="waiting" className="bi-part" aria-labelledby="waiting-title">
      <div className="bi-part-head">
        <h2 id="waiting-title" className="bi-display">
          What we are still checking
        </h2>
        <p>None of this is a finding yet. The score may move once we have checked it.</p>
      </div>
      <ul className="bi-checks">
        {waiting.map((item) => (
          <li key={item.text} className="bi-check bi-check-wide">
            <p>{item.text}</p>
            <ul className="bi-sources">
              {item.sources.map((source) => (
                <li key={source.url}>
                  <Proof url={source.url}>{sanitizeText(source.label, 220)}</Proof>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Scale({ score, named }: { score: number | null; named: boolean }) {
  return (
    <section className="bi-scale" aria-labelledby="scale-title">
      <h2 id="scale-title" className="sr-only">
        What the score means
      </h2>
      <p>
        {COOKED_EXPLAINER} It is not about people, jobs or money. The score is a place in line, so
        it can move when other companies change.
      </p>
      {score !== null && (
        <div className="bi-scale-line" aria-hidden="true">
          <span style={{ left: `${score}%` }} />
        </div>
      )}
      <ol className="bi-levels" data-static="">
        {LEVELS.map((level) => {
          const here = named && score !== null && levelFor(score).id === level.id;
          return (
            <li key={level.id} aria-current={here ? "true" : undefined}>
              <span className="bi-display">{level.name}</span>
              <span className="bi-level-range">
                {level.min}–{level.max}% <span>{level.state}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const PART_HELP: Record<AnswerId, string> = {
  ai: "We look for documented AI work, changes in release frequency and tools that AI assistants can use.",
  safety: "These are signs that anyone can see. We can’t see inside the company.",
};

function Evidence({ result, review }: { result: BoomerResult; review: ReviewPendingAssessment }) {
  const coverage = evidenceCoverage(result.metrics);
  return plainAnswers(result, review).map((answer) => (
    <section key={answer.id} className="bi-part" aria-labelledby={`part-${answer.id}`}>
      <div className="bi-part-head">
        <h2 id={`part-${answer.id}`} className="bi-display">
          {answer.question}
        </h2>
        <p>{PART_HELP[answer.id]}</p>
      </div>
      <ul className="bi-checks">
        {ANSWER_GROUPS[answer.id].map((key) => {
          const metric = result.metrics.find((m) => m.key === key);
          if (key === "aiNative" && !metric) return null;
          const checkedAt = key === "aiNative" ? aiReviewedOn(metric) : result.researchedAt;
          const checked = checkedAt && displayDate(checkedAt);
          if (key === "toolTiers" && (!metric || metric.noData)) return null;
          const facts = plainFacts(result, key);
          const input = coverage.inputs.find((i) => i.key === key);
          const missing = !metric || metric.noData || metric.score === null;
          return (
            <li key={key} className="bi-check">
              <h3>{METRIC_QUESTIONS[key]}</h3>
              <div>
                {facts.map((fact) => (
                  <p key={fact.proof}>
                    <Fact fact={fact} />
                  </p>
                ))}
                {metric?.neutralAiReview && (
                  <p>
                    {sanitizeText(metric.explanation, 500)}
                    <NeutralReviewSources metric={metric} />
                  </p>
                )}
                {!facts.length && !metric?.neutralAiReview && (
                  <p>
                    {missing
                      ? key === "aiNative"
                        ? "No qualifying AI review is on file. This part stays neutral."
                        : "Couldn’t check."
                      : "What we found is in the details below."}
                  </p>
                )}
              </div>
              <p className="bi-check-meta">
                {input && (
                  <span>
                    {metric?.neutralAiReview
                      ? `${metric.baseWeight}% of the score held neutral at 50`
                      : `${Number(input.weight.toFixed(1))}% effective weight`}
                    {input.defaults.length
                      ? " · Default used for " + input.defaults.join(", ")
                      : ""}
                  </span>
                )}
                {checked && (
                  <span>
                    Checked <time dateTime={checkedAt}>{checked}</time>
                  </span>
                )}
                <a href="/#feedback-title">
                  Something wrong?
                  <span className="sr-only"> Tell us about “{METRIC_QUESTIONS[key]}”</span>
                </a>
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  ));
}

function NotChecked({ fixedWeights }: { fixedWeights: boolean }) {
  return (
    <section id="not-checked" className="bi-part" aria-labelledby="not-checked-title">
      <h2 id="not-checked-title" className="bi-display">
        What if we couldn’t check?
      </h2>
      <div className="bi-limits">
        <p>
          {fixedWeights
            ? "When evidence is missing, that part of the score stays at 50. A neutral AI review means we couldn’t verify a qualifying practice. The company may still use AI."
            : "In this earlier method, an area with no facts is left out. For updates and AI helpers, a missing fact can count against the company."}{" "}
          Without evidence about security, we give no score.
        </p>
        <p>
          We only use public facts. If we did not find something, it may still be there. A good
          score is not a promise that nothing will go wrong. It is not a grade for a company’s
          products, prices or jobs.
        </p>
      </div>
    </section>
  );
}

function Share({ result, review }: { result: BoomerResult; review: ReviewPendingAssessment }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { domain } = result.company;
  const [said, setSaid] = useState("");
  const score = result.score!;
  const name = nameOf(result);
  const level = levelFor(score);
  const label = review.pending
    ? reviewHeadline(review)
    : (reportWarning(result, false) ?? `${level.name}: ${level.state.toLowerCase()}`);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      void drawShareCard(el, { name, domain, score, label });
      return;
    }
    // Drawn only when someone scrolls near it.
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        watch.disconnect();
        void drawShareCard(el, { name, domain, score, label });
      },
      { rootMargin: "300px" },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [name, domain, score, label]);

  const save = async () => {
    const el = canvas.current;
    if (!el) return;
    await drawShareCard(el, { name, domain, score, label });
    const blob = await new Promise<Blob | null>((done) => el.toBlob(done, "image/png"));
    if (!blob) return setSaid("Sorry, that did not work. Try again.");
    const file = new File([blob], `${result.company.domain}-${score}-cooked.png`, {
      type: "image/png",
    });
    if (navigator.canShare?.({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
      try {
        await navigator.share({ files: [file], url: location.href });
      } catch {
        /* closed without sharing */
      }
      return;
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    setSaid("Saved.");
  };

  return (
    <section className="bi-share" aria-labelledby="share-title">
      <div>
        <h2 id="share-title" className="bi-display flex items-center gap-3">
          <HeatLogo
            src={result.company.logo}
            domain={result.company.domain}
            name={name}
            score={score}
          />
          Pass it on
        </h2>
        <button type="button" className="bi-solid" onClick={() => void save()}>
          Save the picture
        </button>
        <p role="status">{said}</p>
      </div>
      <canvas
        ref={canvas}
        width={CARD.width}
        height={CARD.height}
        role="img"
        aria-label={`Share card: ${name}, ${score}% cooked. ${label}`}
      />
    </section>
  );
}

/** The new company page. `roasts` are visitors' jokes, kept apart from our findings. `children` is the full report, kept whole behind one button. */
export function HeatCompany({
  result,
  roasts,
  children,
}: {
  result: BoomerResult;
  roasts?: CompanyRoastData | null;
  children: ReactNode;
}) {
  const review = assessReviewPending(result);
  const score = result.incomplete ? null : result.score;
  const pending = score !== null && review.pending;
  const details = useRef<HTMLDetailsElement>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    // The browser can open the server-rendered panel before onToggle is attached.
    if (details.current?.open) setOpened(true);
    // Links to a metric land inside the full report, so open it for them.
    const observer = new MutationObserver(() => scrollToMetric());
    function scrollToMetric() {
      if (!details.current || !location.hash.startsWith("#metric-")) return;
      details.current.open = true;
      setOpened(true);
      const target = document.getElementById(location.hash.slice(1));
      if (target && details.current.contains(target)) {
        observer.disconnect();
        target.scrollIntoView();
      } else observer.observe(details.current, { childList: true, subtree: true });
    }
    scrollToMetric();
    window.addEventListener("hashchange", scrollToMetric);
    return () => {
      observer.disconnect();
      window.removeEventListener("hashchange", scrollToMetric);
    };
  }, []);
  return (
    <>
      <Hero
        result={result}
        review={pending ? review : { ...review, pending: false, details: [] }}
      />
      {roasts && score !== null && (
        <CompanyRoasts
          key={result.company.domain}
          company={{
            domain: result.company.domain,
            name: nameOf(result),
            logo: result.company.logo,
            score,
          }}
          initial={roasts}
        />
      )}
      {pending && <StillChecking result={result} review={review} />}
      <Scale
        score={scoreBasis(result) === "percentile" ? score : null}
        named={!reportWarning(result, pending)}
      />
      <Evidence result={result} review={review} />
      <NotChecked fixedWeights={result.metrics.some((m) => m.key === "aiNative")} />
      {score !== null && scoreBasis(result) === "percentile" && (
        <Share result={result} review={review} />
      )}
      <details
        ref={details}
        className="bi-all"
        onToggle={(event) => {
          if (event.currentTarget.open) setOpened(true);
        }}
      >
        <summary>See all the details</summary>
        <div className="bi-below">
          {mentionsAgencyDate(result) && <p className="bi-agency">{AGENCY_DATE_NOTE}</p>}
          {opened && children}
        </div>
      </details>
    </>
  );
}
