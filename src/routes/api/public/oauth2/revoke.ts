import { createFileRoute } from "@tanstack/react-router";
import { revokeKey, preflight } from "@/lib/roast-agents.server";

/** An agent hands its key back. */
export const Route = createFileRoute("/api/public/oauth2/revoke")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => preflight(),
      POST: async ({ request }) => revokeKey(request),
    },
  },
});
