import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

// Plain-text pages and discovery files for AI agents. Anything it can't answer goes on as normal.
const agentPagesMiddleware = createMiddleware().server(async ({ request, handlerType, next }) => {
  if (handlerType === "serverFn") return next();
  const { agentAnswer, pointAgents } = await import("./lib/agent-pages.server");
  const answer = await agentAnswer(request);
  if (answer) return answer;
  const result = await next();
  // Router renders these pages normally to keep the local retry and search UI.
  // Convert the server route's loader outcome to the HTTP status before streaming.
  const status = result.response.headers.get("X-Report-Status");
  if ((status === "404" || status === "503") && result.response.status === 200) {
    const headers = new Headers(result.response.headers);
    headers.delete("X-Report-Status");
    return new Response(result.response.body, { status: Number(status), headers });
  }
  pointAgents(request, result.response);
  return result;
});

// requestMiddleware runs on every request; functionMiddleware only on server functions, where
// client sendContext is unvalidated input. Append to these arrays, never replace them.
// Enabling Lovable Cloud adds functionMiddleware: [attachSupabaseAuth], the bearer token that
// requireSupabaseAuth server functions need. Add it by hand only if Lovable Cloud or a
// user-managed Supabase project is connected, no middleware here sets Authorization, and the
// project did not intentionally replace it.
export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [errorMiddleware, csrfMiddleware, agentPagesMiddleware],
}));
