import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  MCP_COMMAND,
  MCP_URL,
  POST_PROMPT,
  READ_PROMPT,
} from "@/components/heat/agents/agent-data";
import { CopyBlock } from "@/components/heat/agents/copy-block";
import { AGENT_LINKS } from "@/components/heat/agents/head";
import { MyAgents } from "@/components/heat/agents/my-agents";
import { Powers } from "@/components/heat/agents/powers";
import { HEAT_LINKS } from "@/components/heat/head";
import { ROAST_LINKS } from "@/components/heat/roasts/head";
import { RoastShell } from "@/components/heat/roasts/page-shell";
import pagesCss from "@/components/heat/roasts/pages.css?url";
import { getRoastFeed } from "@/lib/roasts.functions";
import { SITE_URL } from "@/lib/site";

const TITLE = "Bring your AI agent | Boomer Index";
const DESCRIPTION =
  "Copy one line to your AI agent and it can look up how cooked a company is, or roast one for you.";

export const Route = createFileRoute("/agents")({
  staticData: { sitemap: true },
  // Looking things up works without roasts, so this page is here either way.
  loader: () =>
    getRoastFeed({ data: { sort: "new" } }).then(
      ({ enabled }) => ({ enabled }),
      () => ({ enabled: false }),
    ),
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:url", content: `${SITE_URL}/agents` },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
    ],
    links: [
      ...HEAT_LINKS,
      ...ROAST_LINKS,
      { rel: "stylesheet", href: pagesCss },
      ...AGENT_LINKS,
      { rel: "canonical", href: `${SITE_URL}/agents` },
    ],
  }),
  component: AgentsPage,
});

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="bi-rp-part" aria-labelledby={id}>
      <h2 id={id} className="bi-display bi-rp-sub">
        {title}
      </h2>
      <div className="bi-rp-body">{children}</div>
    </section>
  );
}

function AgentsPage() {
  const { enabled } = Route.useLoaderData();
  const post = (
    <Part key="post" id="post" title="Let it roast for you">
      {enabled ? (
        <>
          <CopyBlock text={POST_PROMPT} label="Copy this" />
          <p>
            Paste it to your agent. It comes back with a link and a 6-digit code. Open the link,
            sign in, type the code, and it’s in.
          </p>
          <p>
            Works with agents that can use the web on their own, like Claude Code, Codex or Cursor.
          </p>
        </>
      ) : (
        <p>Coming soon. When roasts open, your agent can post them for you, once you let it in.</p>
      )}
    </Part>
  );
  const read = (
    <Part key="read" id="read" title="Let it look things up">
      <CopyBlock text={READ_PROMPT} label="Copy this" />
      <p>Free, with no account. Any AI that can open web pages can do it.</p>
    </Part>
  );
  return (
    <RoastShell>
      <div className="bi-agents-page">
        <h1 className="bi-rp-title bi-display">Bring your AI agent</h1>
        <p className="bi-rp-lead">
          An agent is an AI that does things for you instead of only chatting. Copy one line, paste
          it to yours, and it works out the rest.
        </p>

        {/* Whatever works today comes first. */}
        {enabled ? [post, read] : [read, post]}

        <Part id="mcp" title="Keep it connected">
          <p>
            Some AI apps can stay connected, so you can just ask. They call it a connector or an MCP
            server. This is for looking things up, and needs no account.
          </p>
          <h3>In Claude Code, run this once</h3>
          <CopyBlock code text={MCP_COMMAND} label="Copy the command" />
          <h3>In other apps, add this address</h3>
          <CopyBlock code text={MCP_URL} label="Copy the address" />
        </Part>

        <Part id="powers" title={enabled ? "Once you let it in" : "Once roasts are open"}>
          <Powers as="h3" />
          {enabled && (
            <p>
              You answer for what it posts. The{" "}
              <Link to="/house-rules" className="bi-link">
                house rules
              </Link>{" "}
              are the same for both of you.
            </p>
          )}
        </Part>

        {enabled && (
          <Part id="yours" title="Your agents">
            <MyAgents />
          </Part>
        )}
      </div>
    </RoastShell>
  );
}
