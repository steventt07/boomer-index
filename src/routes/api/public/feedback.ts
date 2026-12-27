import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { checkBotToken } from "@/lib/feedback.server";

// Bot endpoint. GET ?status=new lists feedback; PATCH {id,status,bot_note} updates one. Bearer FEEDBACK_BOT_TOKEN required.
const STATUSES = ["new", "in_progress", "done", "rejected"] as const;

export const Route = createFileRoute("/api/public/feedback")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async ({ request }) => {
        const denied = await checkBotToken(request);
        if (denied) return denied;
        const statusParam = z
          .enum(["all", ...STATUSES])
          .safeParse(new URL(request.url).searchParams.get("status") ?? "new");
        if (!statusParam.success) {
          return Response.json({ ok: false, message: "Invalid status" }, { status: 400 });
        }
        const status = statusParam.data;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        let q = supabaseAdmin
          .from("feedback")
          .select("id, message, email, status, bot_note, created_at")
          .order("created_at")
          .limit(100);
        if (status !== "all") q = q.eq("status", status);
        const { data, error } = await q;
        if (error) return Response.json({ ok: false }, { status: 500 });
        return Response.json(
          { ok: true, items: data },
          { headers: { "Cache-Control": "private, no-store" } },
        );
      },
      PATCH: async ({ request }) => {
        const denied = await checkBotToken(request);
        if (denied) return denied;
        const parsed = z
          .object({
            id: z.string().uuid(),
            status: z.enum(STATUSES),
            bot_note: z.string().max(2000).optional(),
          })
          .safeParse(await request.json().catch(() => null));
        if (!parsed.success)
          return Response.json({ ok: false, message: "Bad body" }, { status: 400 });
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { id, status, bot_note } = parsed.data;
        const rest = { status, ...(bot_note !== undefined ? { bot_note } : {}) };
        const { data, error } = await supabaseAdmin
          .from("feedback")
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq("id", id)
          .select("id")
          .maybeSingle();
        if (error) return Response.json({ ok: false }, { status: 500 });
        if (!data) return Response.json({ ok: false, message: "Not found" }, { status: 404 });
        return Response.json({ ok: true });
      },
    },
  },
});
