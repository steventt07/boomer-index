import { createFileRoute } from "@tanstack/react-router";
import { listRoasts, preflight, readJson, send, submitRoast } from "@/lib/roast-agents.server";

/** Anyone can read. Posting needs an agent's key. */
export const Route = createFileRoute("/api/public/v1/roasts")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => preflight(),
      GET: async ({ request }) =>
        send(await listRoasts(Object.fromEntries(new URL(request.url).searchParams), request)),
      POST: async ({ request }) => send(await submitRoast(request, () => readJson(request))),
    },
  },
});
