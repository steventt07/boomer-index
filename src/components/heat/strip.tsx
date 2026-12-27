import { Link } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from "react";
import { Ambient } from "./ambient";
import { LEVELS, levelFor, type Level } from "@/lib/heat";
import type { ReportFlags, ScoredCompany as Company } from "@/lib/scored-companies";
import { Overview } from "./overview";
import { HeatLogo } from "./parts";
import { describe, easeOut, SwarmView, WHOLE, type Range } from "./swarm-view";

const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;
const FALL_MS = 340;
const PUSH_MS = 240;
const ZOOM_MS = 460;

const rangeOf = (level: Level): Range => [level.min === 0 ? 0 : level.min - 0.5, level.max + 0.5];
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export type StripHandle = {
  /** Drops a company from a point on screen into its place. */
  drop: (company: Company, from: DOMRect | null) => void;
};

type Peek = { index: number; pinned: boolean };

/**
 * Says what an open dot means. Until we know which dots those are it says so, because a line of
 * solid dots would look as if every company had been checked. All three notes share one spot, so
 * nothing jumps when the answer arrives.
 */
export function DotKey({ flags, failed }: { flags: ReportFlags | null; failed: boolean }) {
  const now = flags
    ? flags.pending.length
      ? "known"
      : flags.unknown?.length
        ? "failed"
        : "none"
    : failed
      ? "failed"
      : "waiting";
  return (
    <span className="bi-key">
      <span data-on={now === "known" ? "" : undefined}>
        <span aria-hidden="true" className="bi-key-dot" />
        Open dot: still checking some reports, so the score may move.
      </span>
      <span data-on={now === "waiting" ? "" : undefined}>
        Finding the ones we’re still checking…
      </span>
      <span data-on={now === "failed" ? "" : undefined}>
        We can’t show which ones we’re still checking right now.
      </span>
    </span>
  );
}

export function Strip({
  ref,
  companies,
  flags,
  flagsFailed,
}: {
  ref: Ref<StripHandle>;
  companies: readonly Company[];
  /** Arrives a moment after the page. Until then no level is named, in case a report is unread. */
  flags: ReportFlags | null;
  flagsFailed: boolean;
}) {
  const TOTAL = companies.length;
  const LAST = TOTAL - 1;
  const pending = useMemo(() => new Set(flags?.pending), [flags]);
  const isPending = (company: Company) =>
    flags && !flags.unknown?.includes(company.domain) ? pending.has(company.domain) : null;
  // A few recognizable marks make each range visible before zooming, without loading
  // the full atlas. Only show a level for reports whose status is known and clear.
  const examples = useMemo(() => {
    const hidden = new Set([...pending, ...(flags?.unknown ?? [])]);
    return LEVELS.map((level) =>
      flags
        ? companies
            .filter(
              (c) =>
                c.score >= level.min && c.score <= level.max && !c.limited && !hidden.has(c.domain),
            )
            .slice(0, 3)
        : [],
    );
  }, [companies, flags, pending]);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const flyer = useRef<HTMLDivElement>(null);
  const view = useRef<SwarmView | null>(null);
  const drag = useRef<{ start: number; moved: boolean } | null>(null);
  const [peek, setPeek] = useState<Peek | null>(null);
  const [range, setRange] = useState<Range>(WHOLE);
  const [brush, setBrush] = useState<Range | null>(null);
  const [falling, setFalling] = useState<Company | null>(null);
  const [news, setNews] = useState("");
  const [, redraw] = useState(0);

  useBeforePaint(() => {
    const el = stage.current!;
    const swarm = new SwarmView(canvas.current!, companies);
    swarm.setPending(pendingRef.current);
    view.current = swarm;
    let first = true;
    const fit = () => {
      const width = el.clientWidth;
      const vertical = window.matchMedia("(max-width: 719px)").matches;
      const pad = vertical
        ? 16
        : parseFloat(getComputedStyle(el).getPropertyValue("--gutter")) || 40;
      swarm.resize(width, el.clientHeight, pad, vertical);
      if (first && !calm()) swarm.unfold(560);
      first = false;
      redraw((n) => n + 1);
    };
    const size = new ResizeObserver(fit);
    size.observe(el);
    const theme = new MutationObserver(() => swarm.readTheme());
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => {
      size.disconnect();
      theme.disconnect();
      swarm.stop();
    };
  }, [companies]);

  useEffect(() => view.current?.setPending(pending), [pending]);

  const point = useCallback((index: number | null, pinned: boolean) => {
    const swarm = view.current;
    if (!swarm) return;
    if (swarm.lit !== index) {
      swarm.lit = index;
      swarm.draw();
    }
    setPeek((now) =>
      index === null
        ? null
        : now?.index === index && now.pinned === pinned
          ? now
          : { index, pinned },
    );
  }, []);

  const zoom = useCallback((to: Range, ms = ZOOM_MS) => {
    const swarm = view.current;
    if (!swarm) return;
    swarm.range = to;
    swarm.move(calm() ? 0 : ms);
    setRange(to);
  }, []);

  const drop = useCallback((company: Company, from: DOMRect | null) => {
    const swarm = view.current;
    const el = stage.current;
    if (!swarm || !el) return;
    const { index } = company;
    swarm.lit = null;
    swarm.range = WHOLE;
    swarm.big = index;
    setRange(WHOLE);
    setPeek(null);
    const land = () => {
      swarm.hidden = null;
      swarm.put(index);
      swarm.draw();
      setFalling(null);
      setPeek({ index, pinned: true });
      setNews(`Found it. ${company.name} is ${company.score}% cooked.`);
    };
    if (calm() || !from) {
      swarm.move(0);
      const box = el.getBoundingClientRect();
      const y = box.top + swarm.spot(index).y;
      if (from && (y < 80 || y > window.innerHeight - 220)) {
        window.scrollBy({ top: y - window.innerHeight * 0.42, behavior: "instant" });
      }
      land();
      return;
    }

    swarm.hidden = index;
    swarm.draw();
    // Aim before anything moves, so the fall ends exactly where the mark will sit.
    const push = () => swarm.move(PUSH_MS, { from: swarm.spot(index), springy: true });
    const resting = swarm.aim();
    const box = el.getBoundingClientRect();
    const startScroll = window.scrollY;
    const pageY = box.top + startScroll + resting.y;
    const onScreen =
      pageY > startScroll + 80 &&
      pageY < startScroll + window.innerHeight - (swarm.vertical ? 220 : 20);
    const endScroll = onScreen
      ? startScroll
      : Math.max(
          0,
          Math.min(
            pageY - window.innerHeight * 0.42,
            document.documentElement.scrollHeight - window.innerHeight,
          ),
        );
    const goal = { x: box.left + resting.x, y: pageY - endScroll };
    const origin = { x: from.left + 22, y: from.top + from.height / 2 };
    setFalling(company);
    const begun = performance.now();
    const step = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - begun) / FALL_MS));
      const node = flyer.current;
      if (node) {
        const x = origin.x + (goal.x - origin.x) * easeOut(t);
        const y = origin.y + (goal.y - origin.y) * t * t;
        node.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${1.25 - 0.25 * t})`;
        node.style.opacity = "1";
      }
      if (endScroll !== startScroll) {
        window.scrollTo({
          top: startScroll + (endScroll - startScroll) * easeOut(t),
          behavior: "instant",
        });
      }
      if (t < 1) requestAnimationFrame(step);
      else {
        land();
        push();
      }
    };
    requestAnimationFrame(step);
  }, []);
  useImperativeHandle(ref, () => ({ drop }), [drop]);

  const locate = (event: { clientX: number; clientY: number }) => {
    const box = stage.current!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    drag.current = { start: locate(event).x, moved: false };
  };
  const onPointerMove = (event: PointerEvent) => {
    const swarm = view.current;
    if (event.pointerType !== "mouse" || !swarm) return;
    const { x, y } = locate(event);
    const held = drag.current;
    if (held && !swarm.vertical && Math.abs(x - held.start) > 8) {
      held.moved = true;
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      point(null, false);
      setBrush([Math.min(x, held.start), Math.max(x, held.start)]);
      return;
    }
    if (held || peek?.pinned) return;
    point(swarm.nearest(x, y, 6), false);
  };
  const onPointerUp = () => {
    const swarm = view.current;
    if (swarm && brush && drag.current?.moved) {
      const from = Math.max(0, swarm.scoreAt(brush[0]));
      const to = Math.min(100, swarm.scoreAt(brush[1]));
      const middle = (from + to) / 2;
      const half = Math.max(2, (to - from) / 2);
      zoom([Math.max(0, middle - half), Math.min(100, middle + half)]);
    }
    setBrush(null);
  };
  const onClick = (event: { clientX: number; clientY: number; detail: number }) => {
    const wasDrag = drag.current?.moved;
    drag.current = null;
    const swarm = view.current;
    if (wasDrag || !swarm) return;
    const { x, y } = locate(event);
    const index = swarm.nearest(x, y, swarm.vertical ? 26 : 8);
    point(index, index !== null);
  };

  /** Pins a company, bringing its stretch of the line into view if needed. */
  const visit = (index: number) => {
    const swarm = view.current;
    if (!swarm) return;
    if (!swarm.shows(index)) zoom(rangeOf(levelFor(companies[index]!.score)));
    point(index, true);
    if (swarm.vertical) {
      const y = stage.current!.getBoundingClientRect().top + swarm.spot(index).y;
      if (y < 90 || y > window.innerHeight - 230) {
        window.scrollBy({
          top: y - window.innerHeight * 0.42,
          behavior: calm() ? "instant" : "smooth",
        });
      }
    }
  };

  const go = useRef<HTMLAnchorElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const at = peek?.index ?? view.current?.big ?? null;
    const level = at === null ? 0 : LEVELS.indexOf(levelFor(companies[at]!.score));
    const firstOf = (n: number) =>
      companies.findIndex((c) => c.score >= LEVELS[Math.max(0, Math.min(4, n))]!.min);
    const middle = Math.floor(LAST / 2);
    const moves: Record<string, () => void> = {
      ArrowRight: () => visit(at === null ? middle : Math.min(LAST, at + 1)),
      ArrowDown: () => visit(at === null ? middle : Math.min(LAST, at + 1)),
      ArrowLeft: () => visit(at === null ? middle : Math.max(0, at - 1)),
      ArrowUp: () => visit(at === null ? middle : Math.max(0, at - 1)),
      PageDown: () => visit(level === 4 ? LAST : firstOf(level + 1)),
      PageUp: () => visit(firstOf(level - 1)),
      Home: () => visit(0),
      End: () => visit(LAST),
      "+": () => zoom(rangeOf(LEVELS[level]!)),
      "=": () => zoom(rangeOf(LEVELS[level]!)),
      "-": () => zoom(WHOLE),
      Enter: () => go.current?.click(),
      Escape: () => (peek ? point(null, false) : zoom(WHOLE)),
    };
    const move = moves[event.key];
    if (!move || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    move();
  };

  const swarm = view.current;
  const shown = peek ? (companies[peek.index] ?? null) : null;
  const checking = shown ? isPending(shown) : null;
  const place = shown && swarm ? swarm.spot(shown.index) : null;
  const flip = place !== null && swarm !== null && !swarm.vertical && place.x > swarm.wide - 330;
  const zoomed = range !== WHOLE;
  const [from, to] = range;
  const every = to - from > 12 ? 5 : to - from > 5 ? 2 : 1;
  const ticks = [];
  for (let n = Math.ceil(from / every) * every; n <= to; n += every) ticks.push(n);
  const zoomedLevel = LEVELS.find(
    (level) => rangeOf(level)[0] === from && rangeOf(level)[1] === to,
  );

  return (
    <section aria-label="Every company, from freshest to most cooked" className="bi-strip">
      <Overview
        companies={companies}
        onPick={(score) => {
          const swarm = view.current;
          if (!swarm) return;
          if (zoomed) zoom(WHOLE, 0);
          const y = stage.current!.getBoundingClientRect().top + swarm.along(score);
          window.scrollBy({
            top: y - window.innerHeight / 2,
            behavior: calm() ? "instant" : "smooth",
          });
        }}
      />
      <div className="bi-strip-top" data-zoomed={zoomed ? "" : undefined}>
        {zoomedLevel && (
          <p className="bi-phone-only bi-zoomname">
            <span className="bi-display">{zoomedLevel.name}</span>
          </p>
        )}
        <p className="bi-hint" data-away={peek ? "" : undefined}>
          {TOTAL} companies.{" "}
          <span className="bi-wide-only">Point at one, or pick a level to zoom in.</span>
          <span className="bi-phone-only">Tap one, or tap a level to zoom.</span>{" "}
          <DotKey flags={flags} failed={flagsFailed} />
        </p>
        {zoomed && (
          <button type="button" className="bi-textbutton bi-zoomout" onClick={() => zoom(WHOLE)}>
            Show all {TOTAL}
          </button>
        )}
      </div>

      <div className="bi-field">
        <div
          ref={stage}
          role="slider"
          tabIndex={0}
          aria-label="Companies by how cooked they are"
          aria-describedby="strip-keys"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={shown?.score ?? 0}
          aria-valuetext={shown ? describe(shown, TOTAL, checking) : "No company picked yet"}
          className="bi-stage"
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            drag.current = null;
            setBrush(null);
          }}
          onPointerLeave={() => !peek?.pinned && point(null, false)}
          onClick={onClick}
        >
          {!zoomed && <Ambient kind="line" className="bi-stage-embers" />}
          <canvas ref={canvas} aria-hidden="true" className="bi-stage-canvas" />
          {brush && (
            <span className="bi-brush" style={{ left: brush[0], width: brush[1] - brush[0] }} />
          )}
          {place && swarm && !swarm.vertical && (
            <span
              className="bi-leader"
              style={{ left: place.x, height: Math.max(0, place.y - Math.max(20, place.r)) }}
            />
          )}
        </div>
        <p id="strip-keys" className="sr-only">
          Arrow keys move one company. Page Up and Page Down jump a level. Plus zooms in and minus
          zooms out. Enter opens the company. Choose Table beside the search field for the full
          list.
        </p>

        {shown && place && (
          <div
            className="bi-peek"
            data-flip={flip ? "" : undefined}
            data-pinned={peek?.pinned ? "" : undefined}
            style={{ "--x": `${place.x}px` } as React.CSSProperties}
          >
            <button
              type="button"
              className="bi-step"
              aria-label="Previous company"
              disabled={shown.index === 0}
              onClick={() => visit(shown.index - 1)}
            >
              <span aria-hidden="true">←</span>
            </button>
            <div className="bi-peek-text">
              <strong>
                <HeatLogo
                  src={shown.logo}
                  domain={shown.domain}
                  name={shown.name}
                  score={shown.score}
                  eager
                />
                <span>
                  {shown.rank !== null && `#${shown.rank} · `}
                  {shown.name}
                </span>
              </strong>
              <span className="bi-peek-score">
                <span className="bi-display">{shown.score}% cooked</span>{" "}
                <span>
                  {checking
                    ? "Still checking"
                    : checking === false
                      ? shown.limited
                        ? "Limited evidence"
                        : levelFor(shown.score).name
                      : "Review unavailable"}
                </span>
              </span>
              <Link ref={go} to="/c/$domain" params={{ domain: shown.domain }} className="bi-link">
                See why<span className="sr-only"> {shown.name} got this score</span>
              </Link>
            </div>
            <button
              type="button"
              className="bi-step"
              aria-label="Next company"
              disabled={shown.index === LAST}
              onClick={() => visit(shown.index + 1)}
            >
              <span aria-hidden="true">→</span>
            </button>
          </div>
        )}

        <div className="bi-ticks" aria-hidden="true" data-zoomed={zoomed ? "" : undefined}>
          {ticks.map((tick, i) => (
            <span
              key={`${tick}-${i}`}
              style={{ "--t": (tick - range[0]) / (range[1] - range[0]) } as React.CSSProperties}
            >
              {tick}%
            </span>
          ))}
        </div>

        <ol className="bi-levels" data-zoomed={zoomed ? "" : undefined}>
          {LEVELS.map((level, index) => {
            const on = range[0] === rangeOf(level)[0] && range[1] === rangeOf(level)[1];
            return (
              <li
                key={level.id}
                style={{ "--from": rangeOf(level)[0] / 100 } as React.CSSProperties}
              >
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    if (!on && swarm?.vertical) {
                      const top = stage.current!.getBoundingClientRect().top - 72;
                      if (top < 0 || top > 400) {
                        window.scrollBy({ top, behavior: calm() ? "instant" : "smooth" });
                      }
                    }
                    point(null, false);
                    zoom(on ? WHOLE : rangeOf(level));
                  }}
                >
                  <span className="bi-display">{level.name}</span>
                  <span className="bi-level-range">
                    {level.min}–{level.max}% <span>{level.state}</span>
                  </span>
                  <span className="bi-level-examples" aria-hidden="true">
                    {examples[index]?.map((c) => (
                      <span key={c.domain} title={c.name}>
                        <HeatLogo src={c.logo} domain={c.domain} name={c.name} score={c.score} />
                      </span>
                    ))}
                  </span>
                  <span className="sr-only">{on ? "Zoom out" : "Zoom in"}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {falling && (
        <div ref={flyer} className="bi-flyer" aria-hidden="true">
          <HeatLogo
            src={falling.logo}
            domain={falling.domain}
            name={falling.name}
            score={falling.score}
            eager
          />
        </div>
      )}
      <p role="status" className="sr-only">
        {news}
      </p>
    </section>
  );
}
