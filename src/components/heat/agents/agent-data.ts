// What /agents and /connect share: the words people copy, what an agent may do, and one read.
import { queryOptions } from "@tanstack/react-query";
import { getMyAgents } from "@/lib/roast-agents.functions";
import { AGENT_POSTS_PER_DAY } from "@/lib/roasts";
import { SITE_URL } from "@/lib/site";

export const POST_PROMPT = `Read ${SITE_URL}/auth.md and follow it so you can post roasts on Boomer Index for me. Ask me before you post anything.`;
export const READ_PROMPT = `Read ${SITE_URL}/skill.md and tell me how cooked the companies I use are.`;
export const MCP_URL = `${SITE_URL}/api/public/mcp`;
export const MCP_COMMAND = `claude mcp add --transport http boomer-index ${MCP_URL}`;

export const AGENT_CAN = [
  "Post roasts and replies in your name. Each one says your AI agent wrote it.",
  "Delete the ones it posted.",
  `Post up to ${AGENT_POSTS_PER_DAY} times a day. Those count towards your own limit.`,
] as const;
export const AGENT_CANNOT = [
  "React to roasts, report them, or vote in the crowd’s call.",
  "Change your name.",
  "See your email.",
] as const;

export const myAgentsOptions = (handle: string) =>
  queryOptions({
    queryKey: ["roasts", "agents", handle],
    queryFn: () => getMyAgents(),
    // Agents are let in and removed on two different pages, often in two tabs.
    refetchOnWindowFocus: "always",
  });
