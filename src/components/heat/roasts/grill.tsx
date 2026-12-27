import { useQuery } from "@tanstack/react-query";
import { displayDate } from "@/lib/display-date";
import type { RoastCompany } from "@/lib/roasts";
import { sanitizeText } from "@/lib/safe-text";
import { hostLabel } from "@/lib/url-host";
import { HeatLogo } from "../parts";
import { grillOptions, openComposer, safeLink } from "./feed-data";

function RoastIt({ company, solid }: { company: RoastCompany; solid?: boolean }) {
  return (
    <button
      type="button"
      className={solid ? "bi-solid" : "bi-textbutton"}
      onClick={() => openComposer({ company })}
    >
      Roast it<span className="sr-only">: {sanitizeText(company.name, 80)}</span>
    </button>
  );
}

/** Real things that happened, for anyone who needs material. */
export function GrillRail() {
  const { data } = useQuery(grillOptions());
  if (!data?.enabled || (!data.today && !data.events.length)) return null;
  const { today, events } = data;
  return (
    <aside className="bi-grill" aria-labelledby="grill-title">
      <h2 id="grill-title">On the grill today</h2>
      {today && (
        <div className="bi-grill-today">
          <HeatLogo
            src={today.company.logo}
            domain={today.company.domain}
            name={today.company.name}
            score={today.company.score}
            eager
          />
          <p className="bi-display">{sanitizeText(today.company.name, 80)}</p>
          <p>{sanitizeText(today.prompt, 240)}</p>
          <RoastIt company={today.company} solid />
        </div>
      )}
      {events.length > 0 && (
        <>
          <h3>Also happened</h3>
          <ul>
            {events.map((event) => {
              const text = sanitizeText(event.text, 240);
              const source = safeLink(event.sourceUrl);
              return (
                <li key={event.id}>
                  <HeatLogo
                    src={event.company.logo}
                    domain={event.company.domain}
                    name={event.company.name}
                    score={event.company.score}
                  />
                  <div>
                    <p>
                      <strong>{sanitizeText(event.company.name, 80)}</strong>
                      {event.quoted ? `“${text}”` : text}
                    </p>
                    <p className="bi-grill-meta">
                      {source && (
                        <a
                          href={source}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="bi-link"
                        >
                          {hostLabel(source)}
                          <span className="sr-only"> (opens in a new tab)</span>
                        </a>
                      )}
                      <time dateTime={event.date}>{displayDate(event.date)}</time>
                      <RoastIt company={event.company} />
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </aside>
  );
}
