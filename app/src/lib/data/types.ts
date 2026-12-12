// Domain types for the artifacts written by the Python indexer (python -m meetgraph.build).

export interface Person {
  name: string;
  email?: string | null;
  organization?: string | null;
  role?: string | null;
}

/** One meeting: notes (Markdown) plus an optional speaker-labelled transcript. */
export interface Meeting {
  id: string;
  title: string;
  /** ISO 8601 date or datetime */
  date: string;
  attendees: Person[];
  /** Organisations represented among the attendees, deduplicated. */
  organizations: string[];
  tags: string[];
  notes: string;
  transcript?: string | null;
}

/** One embedded unit of retrievable text. A meeting yields several chunks. */
export interface Chunk {
  id: string; // `${meetingId}::${kind}::${ord}`
  meetingId: string;
  kind: "notes" | "transcript";
  ord: number;
  text: string;
}

/** How the index was embedded. Queries must be embedded the same way. */
export interface EmbeddingSpec {
  provider: "hash" | "cohere" | "bedrock";
  model: string;
  dim: number;
}

export interface MeetingIndex {
  builtAt: string;
  embedding: EmbeddingSpec;
  meetings: Meeting[];
  chunks: Chunk[];
}
