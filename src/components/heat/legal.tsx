import { Fragment } from "react";
import { displayDate } from "@/lib/display-date";
import { LEGAL_UPDATED, legalPieces, NOT_OPEN_NOTE, type LegalPage } from "@/lib/legal";
import { RoastShell } from "./roasts/page-shell";

function Line({ text }: { text: string }) {
  return legalPieces(text).map((piece, i) =>
    typeof piece === "string" ? (
      <Fragment key={i}>{piece}</Fragment>
    ) : (
      <a key={i} href={piece.href} className="bi-link">
        {piece.label}
      </a>
    ),
  );
}

/** /terms or /privacy. `open` is whether people can sign in yet. */
export function LegalText({ page, open }: { page: LegalPage; open: boolean }) {
  return (
    <RoastShell>
      <h1 className="bi-rp-title bi-display">{page.title}</h1>
      <p className="bi-rp-lead">
        <Line text={page.lead} />
      </p>
      <p className="bi-rp-note bi-legal-date">Last changed {displayDate(LEGAL_UPDATED)}.</p>
      {page.parts.map((part) => (
        <section key={part.id} className="bi-rp-part" aria-labelledby={part.id}>
          <h2 id={part.id} className="bi-display bi-rp-sub">
            {part.title}
          </h2>
          <div className="bi-rp-body">
            {part.accounts && !open && <p className="bi-rp-meta">{NOT_OPEN_NOTE}</p>}
            {part.blocks.map((block, i) =>
              typeof block === "string" ? (
                <p key={i}>
                  <Line text={block} />
                </p>
              ) : (
                <ul key={i} className="bi-rp-bullets">
                  {block.map((item) => (
                    <li key={item}>
                      <Line text={item} />
                    </li>
                  ))}
                </ul>
              ),
            )}
          </div>
        </section>
      ))}
    </RoastShell>
  );
}
