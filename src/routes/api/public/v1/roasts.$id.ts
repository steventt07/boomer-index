import { createFileRoute } from "@tanstack/react-router";
import { preflight, send, showRoast, withdrawRoast } from "@/lib/roast-agents.server";

/** Anyone can read. Deleting needs the key of the agent that posted it. */
export const Route = createFileRoute("/api/public/v1/roasts/$id")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => preflight(),
      GET: async ({ request, params }) => send(await showRoast(params.id, request)),
      DELETE: async ({ request, params }) => send(await withdrawRoast(request, params.id)),
    },
  },
});
