import { createFileRoute } from "@tanstack/react-router";
import { handleContextMonitorWebhook } from "@/lib/monitors.server";

export const Route = createFileRoute("/api/public/webhooks/context-monitor")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => handleContextMonitorWebhook(request),
    },
  },
});
