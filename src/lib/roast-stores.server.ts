// The one place that decides where roasts are kept, and whether they are open yet.
// `ROASTS_DEV` is fixed at build time, so a real build drops every import of the memory store.
import type { AgentStore } from "./roast-agents.store";
import type { XStore } from "./roast-x.store";
import { ROASTS_DEV } from "./roasts.auth";
import type { RoastStore } from "./roasts.store";
import { KeyedTtlCache } from "./server-cache";

const ready = new KeyedTtlCache<boolean>({
  scope: "scored-companies",
  ttlMs: 15_000,
  staleTtlMs: 15_000,
  maxEntries: 1,
});

/** Each gives null until the tables exist. They all arrive in one migration. */
export async function openRoastStore(): Promise<RoastStore | null> {
  const store: RoastStore = ROASTS_DEV
    ? (await import("./roasts-memory.server")).memoryStore
    : (await import("./roasts-db.server")).dbStore;
  return (await ready.getOrLoad("ready", () => store.ready())) ? store : null;
}
export async function openAgentStore(): Promise<AgentStore | null> {
  if (!(await openRoastStore())) return null;
  return ROASTS_DEV
    ? (await import("./roasts-memory.server")).memoryAgents
    : (await import("./roast-agents-db.server")).dbAgents;
}
export async function openXStore(): Promise<XStore | null> {
  if (!(await openRoastStore())) return null;
  return ROASTS_DEV
    ? (await import("./roasts-memory.server")).memoryX
    : (await import("./roast-x-db.server")).dbX;
}
