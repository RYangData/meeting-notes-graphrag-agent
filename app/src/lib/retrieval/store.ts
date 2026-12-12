import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Chunk, EmbeddingSpec, Meeting, MeetingIndex } from "../data/types";
import { HybridRetriever } from "./hybrid";
import { artifactsDir } from "../artifacts";

/**
 * In-memory store loaded once per server process: the meetings, their chunks and the chunk
 * embedding matrix as one Float32Array for fast cosine scans. A few thousand meetings fit easily
 * in memory, where a brute-force scan beats running a vector database.
 * The knowledge graph is loaded separately (lib/graph/store.ts, from graph.json).
 */
export class Store {
  meetings: Meeting[];
  meetingById: Map<string, Meeting>;
  chunks: Chunk[];
  embeddings: Float32Array;
  embedding: EmbeddingSpec;
  builtAt: string;
  private _hybrid?: HybridRetriever;

  constructor(index: MeetingIndex, embeddings: Float32Array) {
    const expected = index.chunks.length * index.embedding.dim;
    if (embeddings.length !== expected) {
      throw new Error(`embeddings.bin has ${embeddings.length} floats, expected ${index.chunks.length}×${index.embedding.dim}=${expected}. Re-run the indexer.`);
    }
    this.meetings = index.meetings;
    this.chunks = index.chunks;
    this.embeddings = embeddings;
    this.embedding = index.embedding;
    this.builtAt = index.builtAt;
    this.meetingById = new Map(index.meetings.map((m) => [m.id, m]));
  }

  static load(dir = artifactsDir()): Store {
    const index = JSON.parse(readFileSync(resolve(dir, "index.json"), "utf8")) as MeetingIndex;
    const buf = readFileSync(resolve(dir, "embeddings.bin"));
    // Copy into a fresh, 4-byte-aligned ArrayBuffer: readFileSync may return a view into Node's
    // shared pool at an offset that is not a multiple of 4, which a Float32Array view rejects.
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    return new Store(index, new Float32Array(ab));
  }

  /** Date range and counts, used by the prompts and the corpus page. */
  summary() {
    const dates = this.meetings.map((m) => m.date).filter(Boolean).sort();
    return {
      meetings: this.meetings.length,
      withTranscript: this.meetings.filter((m) => m.transcript).length,
      chunks: this.chunks.length,
      from: dates[0]?.slice(0, 10) ?? "",
      to: dates[dates.length - 1]?.slice(0, 10) ?? "",
      embedding: this.embedding,
    };
  }

  /** A HybridRetriever bound to this store's corpus and embeddings. */
  hybrid(): HybridRetriever {
    this._hybrid ??= new HybridRetriever({
      chunks: this.chunks,
      embeddings: this.embeddings,
      dim: this.embedding.dim,
      meetings: this.meetings,
    });
    return this._hybrid;
  }
}

let _store: Store | null = null;
export function getStore(): Store {
  _store ??= Store.load();
  return _store;
}
