/**
 * OpenTelemetry tracing → Arize Phoenix (local, no account).
 *
 * The Vercel AI SDK emits OTEL spans for every `streamText` / `generateObject`
 * call when `experimental_telemetry.isEnabled` is set — one span per agent step,
 * per tool call, with token counts and full I/O. We pipe those spans through
 * OpenInference's processor (which rewrites them into LLM-semantic spans Phoenix
 * understands) to a local Phoenix collector at :6006.
 *
 * This module is import-once and idempotent. It is a no-op unless tracing is
 * enabled (PHOENIX_TRACING=1 or NODE_ENV!=test with a reachable collector), so
 * production never pays for an unreachable exporter.
 *
 * Start Phoenix first:  pip install arize-phoenix && phoenix serve
 * Then the app/eval runs auto-export. UI at http://localhost:6006.
 */
import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import { OpenInferenceSimpleSpanProcessor } from "@arizeai/openinference-vercel";
import { SEMRESATTRS_PROJECT_NAME } from "@arizeai/openinference-semantic-conventions";

let started = false;

/** Phoenix OTLP/proto traces endpoint (the collector embedded in the Phoenix server). */
const COLLECTOR = process.env.PHOENIX_COLLECTOR_ENDPOINT || "http://localhost:6006/v1/traces";
const PROJECT = process.env.PHOENIX_PROJECT || "meeting-notes-graphrag-agent";

/**
 * Start the OTEL SDK once. Safe to call from many entry points (route, scripts);
 * subsequent calls are no-ops. Returns true if tracing is active.
 */
export function initTracing(): boolean {
  if (started) return true;
  // Opt-in: only trace when explicitly enabled, so a missing Phoenix server
  // doesn't add latency/log-noise to normal runs.
  if (process.env.PHOENIX_TRACING !== "1") return false;

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: PROJECT,
      // Phoenix groups traces by this project name in the UI.
      [SEMRESATTRS_PROJECT_NAME]: PROJECT,
    }),
    spanProcessors: [
      new OpenInferenceSimpleSpanProcessor({
        exporter: new OTLPTraceExporter({ url: COLLECTOR }),
      }),
    ],
  });

  sdk.start();
  started = true;
  // Flush spans on process exit so short-lived eval scripts don't lose the tail.
  const shutdown = () => sdk.shutdown().catch(() => {});
  process.once("SIGTERM", shutdown);
  process.once("beforeExit", shutdown);
  console.log(`[tracing] Phoenix tracing ON → ${COLLECTOR} (project: ${PROJECT})`);
  return true;
}

/** Telemetry config to spread into streamText/generateObject calls. */
export function telemetry(functionId: string, metadata?: Record<string, string | number | boolean>) {
  if (process.env.PHOENIX_TRACING !== "1") return undefined;
  return {
    isEnabled: true,
    functionId,
    metadata,
  } as const;
}
