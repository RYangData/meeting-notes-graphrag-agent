import { createOpenAI } from "@ai-sdk/openai";

// Optional quota fallback: when the primary chat provider is throttled or out of quota, the chat
// route can re-run the request on any OpenAI-compatible endpoint (for example a hosted open-weight
// model). Off unless all three variables are set:
//   FALLBACK_BASE_URL   e.g. https://<your-endpoint>/v1
//   FALLBACK_API_KEY    sent as "Authorization: Bearer"; set FALLBACK_API_KEY_HEADER=x-api-key for
//                       endpoints that expect the key in that header instead
//   FALLBACK_MODEL      model id at that endpoint

export const FALLBACK_MODEL_ID = process.env.FALLBACK_MODEL || "";

export const fallbackAvailable = () =>
  Boolean(process.env.FALLBACK_BASE_URL && process.env.FALLBACK_API_KEY && process.env.FALLBACK_MODEL);

const headerFetch: typeof fetch = (input, init) => {
  const name = process.env.FALLBACK_API_KEY_HEADER;
  if (!name) return fetch(input, init);
  const headers = new Headers(init?.headers);
  headers.delete("authorization");
  headers.set(name, process.env.FALLBACK_API_KEY || "");
  return fetch(input, { ...init, headers });
};

export function fallbackModel() {
  const provider = createOpenAI({
    baseURL: process.env.FALLBACK_BASE_URL,
    apiKey: process.env.FALLBACK_API_KEY,
    fetch: headerFetch,
  });
  return provider(FALLBACK_MODEL_ID);
}

// True when an error is a quota / throttle / rate-limit (the case the fallback exists for),
// as distinct from configuration or credential failures.
export function isQuotaError(err: unknown): boolean {
  const s = (err instanceof Error ? `${err.name} ${err.message}` : String(err)).toLowerCase();
  return quotaText(s);
}
function quotaText(s: string): boolean {
  return /too many tokens|throttl|quota|rate ?limit|too many requests|429|overloaded|529|serviceunavailable|503/.test(s);
}

// A streamText-like result: exposes the AI SDK data-stream wire format.
interface StreamResult { toDataStream: (opts?: { getErrorMessage?: (error: unknown) => string }) => ReadableStream<Uint8Array>; }

// Stream-level fallback. A quota failure on the answer call can arrive inside the answer stream
// (a data-stream error part, prefix "3:") rather than as a thrown error. So we peek the primary
// stream: if an error part shows up before any text or tool output, abandon it and re-run the answer
// on the fallback model. Once real output has started, the primary passes through untouched.
export async function streamAnswerWithFallback(opts: {
  primary: StreamResult;
  canFallback: boolean;
  buildFallback: () => Promise<StreamResult>;
  toStream: (r: StreamResult) => ReadableStream<Uint8Array>;
  onFallback?: () => void;
}): Promise<ReadableStream<Uint8Array>> {
  const primary = opts.toStream(opts.primary);
  if (!opts.canFallback) return primary;

  const reader = primary.getReader();
  const dec = new TextDecoder();
  const buffered: Uint8Array[] = [];
  let quotaFailed = false;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffered.push(value);
    const text = dec.decode(value, { stream: true });
    // Commit to the primary on real content (0 = text, 9 = tool call, a = tool result). Not on
    // "f:" (step start), which precedes the answer, so a quota error can still follow it.
    if (/(^|\n)[09a]:/.test(text)) break;
    if (/(^|\n)3:/.test(text) && quotaText(text.toLowerCase())) { quotaFailed = true; break; }
  }

  if (quotaFailed) {
    reader.cancel().catch(() => {});
    opts.onFallback?.();
    return opts.toStream(await opts.buildFallback());
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const c of buffered) controller.enqueue(c);
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }
      } catch (e) { controller.error(e); return; }
      controller.close();
    },
    cancel() { reader.cancel().catch(() => {}); },
  });
}
