import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useRoaster } from "@/hooks/use-roaster";
import { getScoredCompanies } from "@/lib/boomer.functions";
import {
  FLAIRS,
  flairFor,
  REPLY_MAX,
  ROAST_MAX,
  STANCE_LABEL,
  STANCES,
  type FlairId,
  type Roast,
  type RoastCompany,
  type RoastInput,
  type Stance,
} from "@/lib/roasts";
import { postRoast } from "@/lib/roasts.functions";
import { sanitizeText } from "@/lib/safe-text";
import { unpackCompanies } from "@/lib/scored-companies";
import { filterSearchSuggestions, type SearchCandidate } from "@/lib/search-suggestions";
import { HeatLogo } from "../parts";
import { DRAFT_KEY, insertRoast, onCompose, safeLink } from "./feed-data";

const LINES = [
  "To whom it may concern, and it should",
  "Nobody asked, so go ahead",
  "Dear sir or madam, I am still on hold",
  "Per my last fax",
  "This could have been an email. Make it a roast",
];
const linesTo = (name: string) => [
  `Dear ${name}, I regret to inform you`,
  `Nobody asked about ${name}, so go ahead`,
  `Dear ${name}, I am still on hold`,
  "Per my last fax",
];
const REPLY_LINES = ["Reply with unearned confidence", "Well, actually", "Per my last reply"];

/** Turns over slowly while the composer is closed. Stays put for anyone who asked for less motion. */
function useTurn(count: number, still: boolean) {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (still || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setTurn((t) => t + 1), 6000);
    return () => clearInterval(timer);
  }, [still]);
  return turn % count;
}

type Draft = {
  company: RoastCompany | null;
  body: string;
  stance: Stance | null;
  flair: FlairId;
  link: string;
};
const BLANK: Draft = { company: null, body: "", stance: null, flair: "hot-take", link: "" };

// Signing in can leave the page or open a new tab, so the draft waits in the browser.
const draftKey = (parentId?: string, domain?: string) =>
  `${DRAFT_KEY}${parentId ?? domain ?? "any"}`;
function readDraft(key: string): (Draft & { waiting: boolean }) | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    return typeof saved?.body === "string" ? { ...BLANK, waiting: false, ...saved } : null;
  } catch {
    return null;
  }
}
function saveDraft(key: string, draft: Draft, waiting: boolean) {
  try {
    if (draft.body.trim()) localStorage.setItem(key, JSON.stringify({ ...draft, waiting }));
    else localStorage.removeItem(key);
  } catch {
    /* private mode: the draft just lives in memory */
  }
}

function CompanyPicker({ onPick }: { onPick: (company: RoastCompany) => void }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // The same list, under the same key, as the line on the home page.
  const { data, isPending } = useQuery({
    queryKey: ["scored-companies"],
    queryFn: async () =>
      (await getScoredCompanies({ data: { part: "companies" } })).companies ?? [],
    staleTime: 60_000,
  });
  const index = useMemo(
    () =>
      unpackCompanies(data ?? []).map(({ domain, name, logo, score }): SearchCandidate => ({
        domain,
        name,
        logo,
        score,
        incomplete: false,
        tag: "",
        hasLookup: true,
      })),
    [data],
  );
  const matches = useMemo(() => filterSearchSuggestions(index, query, 6), [index, query]);
  const listed = open ? matches : [];

  const pick = ({ domain, name, logo, score }: SearchCandidate) =>
    onPick({ domain, name, logo, score });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") setOpen(false);
    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      if (listed[active]) pick(listed[active]);
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    setOpen(true);
    const step = event.key === "ArrowDown" ? 1 : -1;
    if (matches.length) setActive((active + step + matches.length) % matches.length);
  };

  return (
    <div className="bi-search bi-pick">
      <label htmlFor={`${id}-field`}>To</label>
      <input
        id={`${id}-field`}
        type="text"
        role="combobox"
        aria-expanded={listed.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={listed[active] ? `${id}-${active}` : undefined}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        maxLength={200}
        placeholder="Which company?"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      <div className="bi-search-list" hidden={!open || query.trim().length < 2}>
        <ul id={`${id}-list`} role="listbox" aria-label="Companies">
          {listed.map((item, i) => (
            <li
              key={item.domain}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerDown={(event) => event.preventDefault()}
              onPointerMove={() => i !== active && setActive(i)}
              onClick={() => pick(item)}
            >
              <HeatLogo src={item.logo} domain={item.domain} name={item.name} score={item.score} />
              <span>
                {sanitizeText(item.name, 80)} <small>{item.domain}</small>
              </span>
              <span>{item.score}% cooked</span>
            </li>
          ))}
        </ul>
        {!listed.length && (
          <p>{isPending ? "Looking" : "We haven’t checked that one yet. Pick another victim."}</p>
        )}
      </div>
    </div>
  );
}

function Choices<T extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="bi-choices">
      <legend>{legend}</legend>
      <div>
        {options.map(({ id, label }) => (
          <label key={id} data-call={id}>
            <input
              type="radio"
              className="sr-only"
              name={name}
              checked={value === id}
              onChange={() => onChange(id)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const CALLS = [
  ...STANCES.map((id) => ({ id, label: STANCE_LABEL[id] })),
  { id: "none" as const, label: "Not saying" },
];

/** One inviting line until someone takes the bait, then a short letter to write. */
export function Composer({
  company,
  parentId,
  onPosted,
}: {
  company?: RoastCompany;
  parentId?: string;
  onPosted?(r: Roast): void;
}) {
  const client = useQueryClient();
  const { status, withRoaster } = useRoaster();
  const key = draftKey(parentId, company?.domain);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const closing = useRef(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");
  /** Back from signing in, with a letter that never went out. */
  const [back, setBack] = useState(false);

  const to = company ?? draft.company;
  const max = parentId ? REPLY_MAX : ROAST_MAX;
  const left = max - draft.body.trim().length;
  const lines = parentId ? REPLY_LINES : to ? linesTo(sanitizeText(to.name, 80)) : LINES;
  const line = lines[useTurn(lines.length, open)]!;

  const show = () => {
    setSaid("");
    setProblem("");
    setOpen(true);
    requestAnimationFrame(() => {
      root.current?.scrollIntoView({ block: "nearest" });
      (root.current?.querySelector<HTMLElement>("[role=combobox]") ?? field.current)?.focus();
    });
  };
  const close = () => {
    closing.current = true;
    setBack(false);
    setOpen(false);
  };
  // The button that was pressed went away with the form, so the keyboard goes to the line instead.
  useEffect(() => {
    if (!open && closing.current) root.current?.querySelector("button")?.focus();
    closing.current = false;
  }, [open]);
  const change = (part: Partial<Draft>) => {
    const next = { ...draft, ...part };
    setDraft(next);
    setProblem("");
    setSaid("");
    setBack(false);
    saveDraft(key, next, false);
  };

  useEffect(() => {
    const saved = readDraft(key);
    if (saved) {
      const { waiting, ...rest } = saved;
      setDraft(rest);
      setOpen(waiting);
      if (waiting) {
        // They left to sign in. Show them the way back to what they wrote, once.
        saveDraft(key, rest, false);
        setSaid("Not posted yet. Your words are safe.");
        setBack(true);
        requestAnimationFrame(() => root.current?.scrollIntoView({ block: "center" }));
      }
    }
    if (parentId && location.hash === "#reply") show();
    // Runs once per composer: `key` is what makes it a different one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() =>
    onCompose((target) => {
      if (target.parentId !== parentId) return false;
      if (company && target.company && target.company.domain !== company.domain) return false;
      if (target.company && !company) change({ company: target.company });
      show();
      return true;
    }),
  );

  const post = useMutation({
    mutationFn: (input: RoastInput) => postRoast({ data: input }),
    onSuccess: (result) => {
      if (!result.ok) return setProblem(result.message);
      setDraft(BLANK);
      saveDraft(key, BLANK, false);
      close();
      setSaid(
        result.held
          ? "Sent. A person will look at it first, then it goes up. Probably."
          : "It is in print. Regret is free.",
      );
      if (result.held) return;
      insertRoast(client, result.roast);
      void client.invalidateQueries({ queryKey: ["roasts", "crowd", result.roast.company.domain] });
      onPosted?.(result.roast);
    },
    onError: () => setProblem("That didn’t go through. Your words are safe. Try again."),
  });

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (post.isPending) return;
    const receipt = !parentId && flairFor(draft.flair).needsLink === true;
    if (!to) return setProblem("Pick a company first.");
    if (!draft.body.trim()) return setProblem("You have to actually write something.");
    if (left < 0) return setProblem(`Too long by ${-left}. Brevity, please.`);
    if (receipt && !safeLink(draft.link.trim())) {
      return setProblem("Receipts need a link that starts with https://");
    }
    const input: RoastInput = {
      domain: to.domain,
      parentId: parentId ?? null,
      flair: draft.flair,
      stance: draft.stance,
      body: draft.body.trim(),
      link: receipt ? draft.link.trim() : null,
    };
    setProblem("");
    if (status !== "ready") saveDraft(key, draft, true);
    withRoaster(() => post.mutate(input));
  };

  return (
    <div
      ref={root}
      className="bi-composer"
      data-reply={parentId ? "" : undefined}
      data-back={open && back ? "" : undefined}
    >
      {!open ? (
        <button type="button" className="bi-composer-line" onClick={show}>
          <span aria-hidden="true">
            {draft.body.trim() ? `Unfinished: ${draft.body.trim()}` : line}
          </span>
          <b>{parentId ? "Reply" : "Roast"}</b>
          <span className="sr-only">{parentId ? " to this" : " a company"}</span>
        </button>
      ) : (
        <form
          onSubmit={submit}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event);
          }}
        >
          {!parentId &&
            (to ? (
              <p className="bi-composer-to">
                <HeatLogo src={to.logo} domain={to.domain} name={to.name} score={to.score} eager />
                <span>To {sanitizeText(to.name, 80)}</span>
                {!company && (
                  <button
                    type="button"
                    className="bi-textbutton"
                    onClick={() => {
                      change({ company: null });
                      show();
                    }}
                  >
                    Change
                  </button>
                )}
              </p>
            ) : (
              <CompanyPicker
                onPick={(picked) => {
                  change({ company: picked });
                  requestAnimationFrame(() => field.current?.focus());
                }}
              />
            ))}
          <label htmlFor={`${id}-body`} className="sr-only">
            {parentId ? "Your reply" : "Your roast"}
          </label>
          <textarea
            ref={field}
            id={`${id}-body`}
            rows={3}
            dir="auto"
            placeholder={line}
            value={draft.body}
            aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(event) => change({ body: event.target.value })}
          />
          {!parentId && (
            <>
              <Choices
                legend="They are"
                options={CALLS}
                value={draft.stance ?? "none"}
                onChange={(next) => change({ stance: next === "none" ? null : next })}
              />
              <Choices
                legend="Filed as"
                options={FLAIRS}
                value={draft.flair}
                onChange={(flair) => change({ flair })}
              />
              <p className="bi-composer-hint">{flairFor(draft.flair).hint}</p>
              {flairFor(draft.flair).needsLink && (
                <div className="bi-composer-link">
                  <label htmlFor={`${id}-link`}>The receipt</label>
                  <input
                    id={`${id}-link`}
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    maxLength={2000}
                    placeholder="https://"
                    value={draft.link}
                    onChange={(event) => change({ link: event.target.value })}
                  />
                </div>
              )}
            </>
          )}
          <div className="bi-composer-end">
            <button type="submit" className="bi-solid" disabled={post.isPending}>
              {post.isPending ? "Posting" : "Post it"}
            </button>
            <button type="button" className="bi-textbutton" onClick={close}>
              Never mind
            </button>
            {left <= 60 && (
              <p className="bi-composer-count">{left < 0 ? `${-left} too many` : `${left} left`}</p>
            )}
          </div>
          <p id={`${id}-problem`} className="bi-composer-said" role="alert">
            {problem}
          </p>
        </form>
      )}
      <p className="bi-composer-said" role="status">
        {said}
      </p>
    </div>
  );
}
