import { createFileRoute } from "@tanstack/react-router";
import { pollForKey, preflight } from "@/lib/roast-agents.server";

/** An agent asks here until its person has typed the code. */
export const Route = createFileRoute("/api/public/oauth2/token")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => preflight(),
      POST: async ({ request }) => pollForKey(request),
    },
  },
});
