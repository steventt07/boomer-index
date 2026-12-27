import { addressToken } from "./address-retention.server";

const PER_IP_HOUR = 5;

export async function saveFeedback(message: string, email: string | null, address: string) {
  try {
    const ip = addressToken(address, "feedback");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const { count, error: checkError } = await supabaseAdmin
      .from("feedback")
      .select("id", { count: "exact", head: true })
      .eq("ip", ip)
      .gte("created_at", hourAgo);
    if (checkError || count == null) throw new Error();
    if (count >= PER_IP_HOUR)
      return { ok: false as const, message: "Thanks for all the ideas! Try again in an hour." };
    const { error } = await supabaseAdmin.from("feedback").insert({ message, email, ip });
    if (error) throw new Error();
    return { ok: true as const };
  } catch {
    console.error("Feedback could not be saved.");
    return { ok: false as const, message: "Couldn't send that. Please try again." };
  }
}

export async function checkBotToken(request: Request): Promise<Response | null> {
  const secret = process.env["FEEDBACK_BOT_TOKEN"];
  if (!secret) return new Response("Not configured", { status: 503 });
  const token = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return new Response("Unauthorized", { status: 401 });
  const { createHash, timingSafeEqual } = await import("node:crypto");
  const d = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(d(token), d(secret))
    ? null
    : new Response("Unauthorized", { status: 401 });
}
