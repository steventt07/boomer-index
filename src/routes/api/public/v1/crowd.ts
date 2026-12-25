import { createFileRoute } from "@tanstack/react-router";
import { crowdCall, preflight, send } from "@/lib/roast-agents.server";

/** What visitors call a company, beside our score. */
export const Route = createFileRoute("/api/public/v1/crowd")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => preflight(),
      GET: async ({ request }) =>
        send(await crowdCall(new URL(request.url).searchParams.get("domain") ?? "")),
    },
  },
});
