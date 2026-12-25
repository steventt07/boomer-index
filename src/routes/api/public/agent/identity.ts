import { createFileRoute } from "@tanstack/react-router";
import { registerAgent, preflight } from "@/lib/roast-agents.server";

/** Step one for an agent that wants a key. The steps are in /auth.md. */
export const Route = createFileRoute("/api/public/agent/identity")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => preflight(),
      POST: async ({ request }) => registerAgent(request),
    },
  },
});
