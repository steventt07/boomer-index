import { describe, expect, it, vi } from "vitest";
import { createMemory } from "@/lib/roasts-memory.server";
import { DEV_USER_ID } from "@/lib/roasts.auth";
import { SAMPLE_REPLIES, SAMPLE_ROASTS } from "@/lib/roasts-fixtures";
import { describeRoastStore } from "./roasts-store-behaviour";

// The memory store never touches the database.
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

describeRoastStore("memory", async () => {
  const { makeModerator, ...stores } = createMemory();
  return {
    ...stores,
    user: async () => crypto.randomUUID(),
    makeModerator: async (userId) => makeModerator(userId),
  };
});

describe("memory store seed", () => {
  it("starts with the sample roasts and a moderator called you", async () => {
    const { store } = createMemory();
    expect(await store.me(DEV_USER_ID)).toMatchObject({ handle: "you", moderator: true });

    const { roasts } = await store.list({ sort: "new", limit: 50 });
    expect(roasts).toHaveLength(SAMPLE_ROASTS.length);
    for (const sample of [...SAMPLE_ROASTS, ...SAMPLE_REPLIES]) {
      expect(await store.get(sample.id)).toMatchObject({
        body: sample.body,
        author: sample.author,
        domain: sample.company.domain,
        reactions: sample.reactions,
        replyCount: sample.replyCount,
        createdAt: sample.createdAt,
        agent: sample.agent,
      });
    }
    const oracle = await store.crowd("oracle.com");
    expect(oracle.cooked + oracle.cooking).toBeGreaterThanOrEqual(5);
  });

  it("does not let a moderator ban themselves", async () => {
    expect(await createMemory().store.ban(DEV_USER_ID, "you")).toBe(false);
  });
});
