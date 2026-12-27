import { Link } from "@tanstack/react-router";
import {
  AI_PICKS,
  answersOf,
  countPicks,
  placeLabel,
  reportDomain,
  topPicks,
  type PickTopic,
} from "@/lib/ai-picks";
import { PICKS_PAGE } from "@/lib/ai-picks-words";
import { RoastShell } from "./roasts/page-shell";

function Topic({ topic }: { topic: PickTopic }) {
  const rows = topPicks(topic);
  const more = countPicks(topic).length - rows.length;
  const heading = `${topic.id}-title`;
  return (
    <section id={topic.id} className="bi-rp-part" aria-labelledby={heading}>
      <h2 id={heading} className="bi-display bi-rp-sub">
        {topic.title}
      </h2>
      <div className="bi-rp-body">
        <table className="bi-table">
          <caption>Out of {answersOf(topic).length} answers</caption>
          <thead>
            <tr>
              <th scope="col">Company</th>
              <th scope="col">Picked</th>
              <th scope="col">Came first</th>
              <th scope="col">Best place</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, listed, first, best }) => {
              const domain = reportDomain(name);
              return (
                <tr key={name}>
                  <th scope="row">
                    {domain ? (
                      <Link to="/c/$domain" params={{ domain }}>
                        {name}
                      </Link>
                    ) : (
                      name
                    )}
                  </th>
                  <td>{listed}</td>
                  <td>{first}</td>
                  <td>{placeLabel(best)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {topic.neverNamed.map((name) => (
          <p key={name}>We looked for {name} too. No answer mentions it at all.</p>
        ))}
        {more > 0 && <p className="bi-rp-meta">{more} more came up. They’re in the lists below.</p>}
        <details>
          <summary>All {topic.questions.length} questions and every pick</summary>
          <ol className="bi-picks-asked">
            {topic.questions.map(({ ask, claude, chatgpt }) => (
              <li key={ask}>
                <h3>{ask}</h3>
                <dl>
                  <dt>Claude</dt>
                  {claude.map((picks, i) => (
                    <dd key={i}>{picks}</dd>
                  ))}
                  <dt>ChatGPT</dt>
                  {chatgpt.map((picks, i) => (
                    <dd key={i}>{picks}</dd>
                  ))}
                </dl>
              </li>
            ))}
          </ol>
        </details>
      </div>
    </section>
  );
}

function Notes({ id, title, lines }: { id: string; title: string; lines: readonly string[] }) {
  return (
    <section className="bi-rp-part" aria-labelledby={id}>
      <h2 id={id} className="bi-display bi-rp-sub">
        {title}
      </h2>
      <ul className="bi-rp-body bi-rp-bullets">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}

export function AiPicks() {
  return (
    <RoastShell>
      <div className="bi-picks">
        <h1 className="bi-rp-title bi-display">{PICKS_PAGE.title}</h1>
        <p className="bi-rp-lead">{PICKS_PAGE.lead}</p>
        <p className="bi-rp-note">{PICKS_PAGE.note}</p>
        <nav aria-label="What we asked about">
          <ul className="bi-picks-jump">
            {AI_PICKS.topics.map(({ id, title }) => (
              <li key={id}>
                <a href={`#${id}`} className="bi-link">
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        {AI_PICKS.topics.map((topic) => (
          <Topic key={topic.id} topic={topic} />
        ))}
        <Notes id="how" title="How we asked" lines={PICKS_PAGE.how} />
        <Notes id="limits" title="What this can’t tell you" lines={PICKS_PAGE.limits} />
      </div>
    </RoastShell>
  );
}
