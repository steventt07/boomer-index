/** A plain web link, or null for anything else. */
export function safePublicUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    const web = url.protocol === "https:" || url.protocol === "http:";
    return web && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}
