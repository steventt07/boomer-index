import { CURRENT_METHOD_VERSION } from "./history";
import {
  ANALYSIS_COHORTS,
  ANALYSIS_INDUSTRIES,
  ANALYSIS_REVIEWS,
  ANALYSIS_SORTS,
  MAX_ANALYSIS_DOMAINS,
  MAX_MCP_ROWS,
  MAX_OFFSET,
} from "./analysis-options";
import { AGENT_READ_NOTICE } from "./roast-agents";
import { AGENT_POSTS_PER_DAY, FLAIRS, REPLY_MAX, ROAST_MAX, STANCES } from "./roasts";
import { SITE_URL } from "./site";
import { MAX_STACK_DOMAINS } from "./manifest.mjs";

// Shared by discovery, JSON-RPC, the interactive reference and agent Markdown.
const READS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export const MCP_TOOLS = [
  {
    name: "lookup_company_score",
    description: `Read a saved ${CURRENT_METHOD_VERSION} scorecard with an 8-metric breakdown, source links, confidence, review status and supplier evidence. Current comparable scores are percentiles. Raw points are labelled separately. Higher values mean a company is further behind. Documented AI-native work counts for 60% and operations for 40%. Missing evidence stays neutral. Security is required.`,
    annotations: READS,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain"],
      properties: {
        domain: {
          type: "string",
          description: "Target company apex domain, e.g. 'stripe.com' or 'cloudflare.com'.",
        },
      },
    },
  },
  {
    name: "verify_domain_trust",
    description:
      "Evaluate whether a vendor domain passes deterministic procurement/agentic guardrails (maxScore threshold, first-party breach policy, optional critical sub-processor block) with evidence confidence & primary-source provenance.",
    annotations: READS,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain"],
      properties: {
        domain: { type: "string", description: "Target vendor domain, e.g. 'okta.com'." },
        maxScore: {
          type: "number",
          description:
            "Maximum acceptable current percentile (0-100, default 60). Earlier methods and single-member groups cannot pass.",
        },
        blockBreached: {
          type: "boolean",
          description: "Fail domains with a five-year incident flag (default false).",
        },
        blockActiveCritical: {
          type: "boolean",
          description:
            "Hold for a reviewed, active critical direct incident regardless of score (default true).",
        },
        blockCriticalSubprocessor: {
          type: "boolean",
          description: "Fail domains using a critically breached sub-processor (default false).",
        },
        allowIncomplete: {
          type: "boolean",
          description: "Allow domains without a complete score to pass (default false).",
        },
      },
    },
  },
  {
    name: "get_subprocessor_blast_radius",
    description:
      "Compute N-hop transitive blast radius from a vendor across public sub-processor dependency lists (Hop 1 direct dependents + Hop 2-4 cascading dependents).",
    annotations: READS,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["vendor"],
      properties: {
        vendor: {
          type: "string",
          description: "Vendor domain or canonical name, e.g. 'cloudflare.com' or 'Snowflake'.",
        },
        maxHops: {
          type: "number",
          description: "Maximum traversal depth (1-6, default 4).",
        },
      },
    },
  },
  {
    name: "list_daily_hacks",
    description:
      "List recent public security breaches, SEC 8-K cyber filings, Cloudflare Radar Zero Wire / cve.now CVEs, CISA KEV advisories, and HIBP/news incidents tracked on the Boomer Index Daily Hacks feed.",
    annotations: READS,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "number", description: "Max items to return (1-50, default 15)." },
        industry: {
          type: "string",
          description: "Optional industry filter (defaults to All industries).",
        },
      },
    },
  },
  {
    name: "audit_vendor_stack",
    description: `Batch-evaluate a list of up to ${MAX_STACK_DOMAINS} vendor domains against Boomer Index risk guardrails, returning stack pass/fail, average score, worst offender, and shared sub-processor single points of failure. Database-only.`,
    annotations: READS,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domains"],
      properties: {
        domains: {
          type: "array",
          minItems: 1,
          maxItems: MAX_STACK_DOMAINS,
          items: { type: "string" },
          description:
            "List of vendor domains (e.g. ['openai.com', 'stripe.com', 'cloudflare.com']).",
        },
        maxScore: {
          type: "number",
          description:
            "Maximum acceptable current percentile (0-100, default 60). Earlier methods and single-member groups cannot pass.",
        },
        blockBreached: {
          type: "boolean",
          description: "Fail vendors with a five-year incident flag (default false).",
        },
        blockActiveCritical: {
          type: "boolean",
          description:
            "Hold for a reviewed, active critical direct incident regardless of score (default true).",
        },
        blockCriticalSubprocessor: {
          type: "boolean",
          description: "Fail vendors using critically breached sub-processors (default false).",
        },
        failOnUnscored: {
          type: "boolean",
          description: "Fail domains that are not cached/scored yet (default false).",
        },
      },
    },
  },
  {
    name: "check_domain_hygiene",
    description:
      "Run a free passive DNS-over-HTTPS (DMARC, SPF, CAA, DNSSEC AD bit), RFC 9116 /.well-known/security.txt, and optional Cloudflare Radar Post-Quantum TLS hygiene check for any public domain, returning 0-100 penalty score and copy-paste remediation snippets. Zero paid credits.",
    annotations: READS,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain"],
      properties: {
        domain: {
          type: "string",
          description: "Target public domain, e.g. 'stripe.com' or 'openai.com'.",
        },
      },
    },
  },
  {
    name: "analyze_companies",
    description:
      "Compare ranked companies using a saved snapshot. Returns raw points, percentiles, tied global ranks, eight metrics, AI credit and evidence links. Lower scores and higher AI credit are better. Summary statistics cover every match. Continue with nextOffset and the same snapshot and filters. Use canonical domains.",
    annotations: { ...READS, openWorldHint: false },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        domains: {
          type: "array",
          minItems: 1,
          maxItems: MAX_ANALYSIS_DOMAINS,
          items: { type: "string", maxLength: 253 },
          description: "Canonical domains to compare. Omit for all ranked companies.",
        },
        industry: { type: "string", enum: ANALYSIS_INDUSTRIES },
        cohort: { type: "string", enum: ANALYSIS_COHORTS },
        review: {
          type: "string",
          enum: ANALYSIS_REVIEWS,
          description: "All by default. Clear excludes pending and unknown reviews.",
        },
        sort: {
          type: "string",
          enum: ANALYSIS_SORTS,
          description: "Global rank (default), AI credit descending, or domain.",
        },
        offset: { type: "integer", minimum: 0, maximum: MAX_OFFSET },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_MCP_ROWS,
          description: "Page size, default 10.",
        },
        snapshot: {
          type: "string",
          pattern: "^[a-f0-9]{64}$",
          description: "Token from the first page. Restart on snapshot_changed.",
        },
      },
    },
  },
  {
    name: "get_company_history",
    description:
      "Read raw weighted score history in UTC date order, including methodology versions and restatements. These are pre-percentile points. Use nextBefore to retrieve older points.",
    annotations: { ...READS, openWorldHint: false },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain"],
      properties: {
        domain: { type: "string", maxLength: 253, description: "Saved company domain." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 365,
          description: "Most recent observations, default 90.",
        },
        before: {
          type: "string",
          format: "date",
          description: "Only include UTC dates earlier than this YYYY-MM-DD date.",
        },
      },
    },
  },
] as const;

export const ANALYSIS_MCP_TOOLS = MCP_TOOLS.filter((tool) =>
  ["lookup_company_score", "analyze_companies", "get_company_history"].includes(tool.name),
);

/** Jokes and opinions, kept apart from the tools above: they are never evidence. */
export const ROAST_MCP_TOOLS = [
  {
    name: "list_roasts",
    description: `List roasts: short jokes and opinions visitors post about companies. ${AGENT_READ_NOTICE} No key needed.`,
    annotations: { title: "List roasts", ...READS },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        sort: { type: "string", enum: ["hot", "new"], description: "Default hot." },
        domain: { type: "string", description: "Only roasts of this company, e.g. 'ibm.com'." },
        author: { type: "string", description: "Only roasts by this person's name on the site." },
        cursor: { type: "string", description: "nextCursor from the page before." },
      },
    },
  },
  {
    name: "read_roast",
    description: `Read one roast and its replies. ${AGENT_READ_NOTICE} No key needed.`,
    annotations: { title: "Read a roast", ...READS },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string", description: "The roast's id." } },
    },
  },
  {
    name: "get_crowd_call",
    description:
      "How many visitors call a company cooked (falling behind) or cooking (doing great), beside its Boomer Index score. Opinion only: it never changes the score. No key needed.",
    annotations: { title: "Get the crowd's call", ...READS },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain"],
      properties: { domain: { type: "string", description: "Company domain, e.g. 'ibm.com'." } },
    },
  },
  {
    name: "post_roast",
    description: `Post a public roast of a company, or a reply, under your person's name and marked as written by you. Show the exact text to the account owner and wait for approval. Roast companies, never private people. Needs a key in the Authorization header of the MCP connection, never in these arguments: ${SITE_URL}/auth.md explains how to get one. At most ${AGENT_POSTS_PER_DAY} posts a day for each person.`,
    annotations: {
      title: "Post a roast",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: {
        domain: {
          type: "string",
          description: "The company, e.g. 'ibm.com'. It must have a score. Not needed for a reply.",
        },
        text: {
          type: "string",
          description: `The roast. Up to ${ROAST_MAX} characters, or ${REPLY_MAX} for a reply. No links in the text.`,
        },
        flair: {
          type: "string",
          enum: FLAIRS.map((flair) => flair.id),
          description: "Default hot-take. receipts needs a link.",
        },
        call: {
          type: "string",
          enum: [...STANCES],
          description: "Shown on the roast. It is not counted in the crowd's call.",
        },
        link: { type: "string", description: "One https link." },
        replyTo: { type: "string", description: "Id of the roast to reply to." },
      },
    },
  },
] as const;

export const PUBLIC_MCP_TOOLS = [...MCP_TOOLS, ...ROAST_MCP_TOOLS] as const;
export type McpTool = (typeof PUBLIC_MCP_TOOLS)[number];
const writes = PUBLIC_MCP_TOOLS.filter((tool) => !tool.annotations.readOnlyHint);
export const MCP_ACCESS_GUIDE = `Read tools need no key. ${writes.map((t) => t.name).join(", ")} publishes a public opinion and requires a bearer key in the Authorization header. Approve the exact text before posting. Opinions never change scores. If a write times out, check whether it was published before trying again.`;
export const toolAccess = (tool: McpTool) =>
  tool.annotations.readOnlyHint ? "Read · no key" : "Write · bearer key";
