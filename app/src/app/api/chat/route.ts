import { streamText, type CoreMessage } from "ai";
import { chatConfigured, chatModel, fastModel, llmProvider } from "@/lib/providers/chat";
import { conversationalPrompt, metaPrompt } from "@/lib/agent/prompt";
import { trimHistory } from "@/lib/agent/context";
import { triage, type Intent } from "@/lib/agent/triage";
import { runArchitecture, type Architecture } from "@/lib/agent/architectures";
import { initTracing, telemetry } from "@/lib/observability/tracing";
import { fallbackAvailable, fallbackModel, isQuotaError, streamAnswerWithFallback, FALLBACK_MODEL_ID } from "@/lib/providers/fallback";

export const runtime = "nodejs";
export const maxDuration = 300;

// Start OpenTelemetry → Phoenix tracing once per server process (no-op unless PHOENIX_TRACING=1).
initTracing();

export async function POST(req: Request) {
  if (!chatConfigured()) {
    const hint = llmProvider() === "anthropic"
      ? "Set ANTHROPIC_API_KEY (or LLM_PROVIDER=bedrock with BEDROCK_CHAT_MODEL and BEDROCK_FAST_MODEL)."
      : "Set BEDROCK_CHAT_MODEL and BEDROCK_FAST_MODEL, and make AWS credentials available.";
    return Response.json({ error: `No chat model configured. ${hint}` }, { status: 503 });
  }
  try {
    const body = (await req.json()) as { messages: CoreMessage[]; architecture?: Architecture };
    const messages = body.messages;
    const arch: Architecture = body.architecture === "B" || body.architecture === "C" ? body.architecture : "A";
    if (!Array.isArray(messages) || messages.length === 0) {
      return Response.json({ error: "No messages provided." }, { status: 400 });
    }

    const { messages: trimmed, truncated } = trimHistory(messages);
    let model = chatModel();
    let usingFallback = false;

    // Triage routes the message before any retrieval: conversational and system intents are
    // answered directly; corpus questions go through the selected architecture (A/B/C).
    // Triage is the first model call, so a quota failure here switches the whole request to the
    // optional fallback model (when one is configured).
    let intent: Intent;
    try {
      ({ intent } = await triage(fastModel(), trimmed, telemetry("triage")));
    } catch (err) {
      if (!(isQuotaError(err) && fallbackAvailable())) throw err;
      console.warn(`Primary model throttled; falling back to ${FALLBACK_MODEL_ID}.`);
      usingFallback = true;
      model = fallbackModel();
      ({ intent } = await triage(model, trimmed, telemetry("triage", { fallback: true })));
    }

    // Architectures B and C retrieve server-side; collect the meetings they surfaced so the eval
    // (and the response header) can report retrieval recall.
    const retrieved: string[] = [];
    const errMsg = (err: unknown) => {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      console.error("chat stream error:", msg);
      return `Stream error: ${msg}`;
    };

    const buildResult = (answerModel: typeof model) => {
      if (intent === "corpus") {
        return runArchitecture(arch, {
          model: answerModel, messages: trimmed, system: "",
          telemetry: telemetry("chat", { intent, arch, fallback: answerModel !== model }),
          onRetrieved: (ids) => retrieved.push(...ids),
        });
      }
      const base = intent === "conversational" ? conversationalPrompt() : metaPrompt();
      const system = truncated
        ? `${base}\n\nNote: earlier conversation was truncated to fit the context window. If the user refers to something no longer visible, ask them to restate it.`
        : base;
      return Promise.resolve(streamText({
        model: answerModel, system, messages: trimmed, maxSteps: 1,
        experimental_telemetry: telemetry("chat", { intent, arch, fallback: answerModel !== model }),
      }));
    };

    const stream = await streamAnswerWithFallback({
      primary: await buildResult(model),
      canFallback: !usingFallback && fallbackAvailable(),
      buildFallback: () => buildResult(fallbackModel()),
      toStream: (r) => r.toDataStream({ getErrorMessage: errMsg }),
      onFallback: () => { usingFallback = true; console.warn(`Answer throttled; streaming via ${FALLBACK_MODEL_ID}.`); },
    });

    const res = new Response(stream, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "X-Vercel-AI-Data-Stream": "v1" },
    });
    if (retrieved.length) res.headers.set("X-Retrieved-Meetings", [...new Set(retrieved)].join(","));
    if (usingFallback) res.headers.set("X-Model-Fallback", FALLBACK_MODEL_ID);
    return res;
  } catch (err) {
    console.error("chat route error:", err);
    return Response.json(
      { error: "Chat request failed. Check the model provider credentials and that the artifacts folder has been built." },
      { status: 503 },
    );
  }
}
