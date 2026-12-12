import { markdownToHtml } from "./markdown";
import type { Source } from "@/components/Citations";

const MARKER = "===RESPONSE===";

/** Split an assistant turn into the reasoning preamble and the final answer.
 *  Before the marker streams in, everything is still "thinking". */
export function splitThinking(content: string): { thinking: string; answer: string; hasAnswer: boolean } {
  const i = content.indexOf(MARKER);
  if (i === -1) return { thinking: content.trim(), answer: "", hasAnswer: false };
  return {
    thinking: content.slice(0, i).trim(),
    answer: content.slice(i + MARKER.length).trim(),
    hasAnswer: true,
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Resolve a single inline citation's title text to a source, fuzzy. */
function matchSource(titlePart: string, sources: Source[], byTitle: Map<string, Source>): Source | undefined {
  let src = byTitle.get(norm(titlePart));
  if (!src) {
    const n = norm(titlePart);
    src = sources.find((s) => norm(s.title).includes(n) || n.includes(norm(s.title)));
  }
  return src;
}

/** The meetingIds actually cited in the answer text, in first-seen order.
 *  Used to scope the "sources" panel to only what the response references. */
export function citedSourceIds(answer: string, sources: Source[]): string[] {
  const byTitle = new Map<string, Source>();
  for (const s of sources) byTitle.set(norm(s.title), s);
  const seen: string[] = [];
  for (const m of answer.matchAll(/\[([^\]]+?)\]/g)) {
    const titlePart = m[1].split(/—|–|-\s|\|/)[0].trim();
    const src = matchSource(titlePart, sources, byTitle);
    if (src && !seen.includes(src.meetingId)) seen.push(src.meetingId);
  }
  return seen;
}

/** Render the final answer to HTML, turning inline [Title — YYYY-MM-DD] citations
 *  into clickable numbered markers <button data-cite="<meetingId>">n</button>.
 *  Each distinct cited source gets a stable number (1-based, in first-seen order)
 *  aligned with the `sources` list. Unmatched citations are left as plain text. */
export function renderAnswer(answer: string, sources: Source[]): { html: string; order: string[] } {
  // index sources by normalized title for fuzzy matching against inline cites
  const byTitle = new Map<string, Source>();
  for (const s of sources) byTitle.set(norm(s.title), s);

  const order: string[] = []; // meetingIds in citation order
  const numberOf = (id: string) => {
    const at = order.indexOf(id);
    if (at !== -1) return at + 1;
    order.push(id);
    return order.length;
  };

  // Match [Anything — date] or [Anything - date] or [Anything]; resolve to a source.
  const cited = answer.replace(/\[([^\]]+?)\]/g, (full, inner: string) => {
    const titlePart = inner.split(/—|–|-\s|\|/)[0].trim(); // drop the " — date" tail
    const src = matchSource(titlePart, sources, byTitle);
    if (!src) return full; // leave unmatched citations untouched
    const num = numberOf(src.meetingId);
    return `{{CITE:${src.meetingId}:${num}}}`;
  });

  // markdown → HTML, then swap the placeholders for real buttons (after escaping
  // so the markdown renderer never sees our HTML).
  let html = markdownToHtml(cited);
  html = html.replace(/\{\{CITE:([^:]+):(\d+)\}\}/g, (_m, id: string, num: string) => {
    return `<button type="button" class="cite-marker" data-cite="${esc(id)}">${num}</button>`;
  });
  return { html, order };
}
