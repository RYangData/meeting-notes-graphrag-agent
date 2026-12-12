import { tool } from "ai";
import { z } from "zod";
import {
  semanticSearch,
  keywordSearch,
  getMeeting,
} from "../retrieval/search";
import { graphRetrieve, expandGraph } from "../graph/retrieve";

/**
 * Tools exposed to the agent. Each returns compact JSON (headers + snippets, not
 * full transcripts) so the model can survey many meetings cheaply, then pull
 * full detail for only the few it commits to. This is the core of context
 * management: retrieval is iterative and the model controls how much it loads.
 *
 * Every execute is wrapped so a backend failure (a throttled provider, expired
 * credentials) returns an {error} the model can recover from, instead of throwing
 * and killing the whole stream.
 */
async function safe<T>(fn: () => Promise<T> | T): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    console.error("tool error:", e);
    return { error: `Tool failed: ${(e as Error)?.message ?? "unknown"}. Try a different query or tool.` };
  }
}

export const tools = {
  semantic_search: tool({
    description:
      "Hybrid semantic + keyword search over meetings (with cross-encoder reranking when configured). The primary retrieval tool for almost every query. Returns the most relevant meetings with snippets. Set hyde=true only for vague, broad or thematic queries (e.g. 'how do we handle incidents', 'what worries our customers'): it broadens recall but adds a model call and can hurt precise lookups, so leave it off for specific factual questions.",
    parameters: z.object({
      query: z.string().describe("Natural-language description of what to find"),
      limit: z.number().int().min(1).max(20).optional().describe("Max meetings to return (default 8)"),
      hyde: z.boolean().optional().describe("Enable HyDE query expansion for vague/open-ended queries only (default false)"),
    }),
    execute: ({ query, limit, hyde }) => safe(async () => ({ results: await semanticSearch(query, { limit, hyde }) })),
  }),

  keyword_search: tool({
    description:
      "Exact keyword/substring search over titles, notes, and transcripts. Use for specific names, quotes, product names, acronyms, or jargon that semantic search may blur.",
    parameters: z.object({
      query: z.string().describe("Words/phrase to match literally"),
      limit: z.number().int().min(1).max(20).optional(),
    }),
    execute: ({ query, limit }) => safe(() => ({ results: keywordSearch(query, limit) })),
  }),

  graph_retrieve: tool({
    description:
      "Knowledge-graph retrieval over typed nodes (people and organisations from the attendee lists, plus the schema's extracted types such as teams, projects, customers, topics, decisions and action items) and typed relationships. Use for relational, history, 'how has X evolved' and 'what keeps coming up' queries: 'how has our relationship with X developed', 'history of project Z', 'decisions about the launch date'. Resolves an entity or topic and returns its meetings in chronological order plus the typed relationships in its neighbourhood. Provide `entity` for a person, organisation, team or customer, `topic` for a theme or project, or `query` as a free-text fallback.",
    parameters: z.object({
      entity: z.string().optional().describe("A person, organisation, team or customer name"),
      topic: z.string().optional().describe("A theme or project (e.g. 'pricing', 'billing migration')"),
      query: z.string().optional().describe("Free-text fallback when no clean entity/topic is named"),
      limit: z.number().int().min(1).max(60).optional().describe("Max meetings (default 25)"),
    }),
    execute: ({ entity, topic, query, limit }) => safe(() => graphRetrieve({ entity, topic, query, limit })),
  }),

  expand_graph: tool({
    description:
      "Expand further hops from entities returned by graph_retrieve (lazy multi-hop). Use when one hop wasn't enough, e.g. to find which projects or decisions connect two customers, or to trace a decision's SUPERSEDES chain. Pass the entity ids from graph_retrieve's entryEntities.",
    parameters: z.object({
      entityIds: z.array(z.string()).describe("Entity ids from graph_retrieve.entryEntities[].id"),
      hops: z.number().int().min(1).max(3).optional().describe("Hops to expand (default 2)"),
      relTypes: z.array(z.string()).optional().describe("Restrict to relationship types, e.g. ['DISCUSSED','ABOUT','SUPERSEDES']"),
    }),
    execute: ({ entityIds, hops, relTypes }) => safe(() => expandGraph({ entityIds, hops, relTypes })),
  }),

  get_meeting: tool({
    description:
      "Fetch full detail for one meeting by id: title, date, attendees, full notes, and optionally the transcript. Use after a search to read the complete context before answering.",
    parameters: z.object({
      meetingId: z.string(),
      includeTranscript: z.boolean().optional().describe("Include the raw transcript (long); default false"),
    }),
    execute: ({ meetingId, includeTranscript }) => safe(() => getMeeting(meetingId, includeTranscript ?? false)),
  }),
};
