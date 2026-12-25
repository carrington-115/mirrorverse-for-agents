// This module MUST be imported before any other application code so the
// OTel TracerProvider is registered before any spans are created.
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";

import { logFailure } from "./log-failure";

// Kept on globalThis: each API route can load its own copy of this module, but
// OTel accepts only one provider per process. All copies must flush that one.
const shared = globalThis as typeof globalThis & {
  __langfuseSpanProcessor?: LangfuseSpanProcessor;
};

// LangfuseSpanProcessor reads LANGFUSE_SECRET_KEY, LANGFUSE_PUBLIC_KEY,
// and LANGFUSE_BASE_URL from env automatically — only instantiate when
// the keys are present so the app works without Langfuse configured.
if (
  !shared.__langfuseSpanProcessor &&
  process.env.LANGFUSE_SECRET_KEY &&
  process.env.LANGFUSE_PUBLIC_KEY
) {
  const processor = new LangfuseSpanProcessor();
  shared.__langfuseSpanProcessor = processor;

  const provider = new NodeTracerProvider({ spanProcessors: [processor] });
  provider.register();

  console.log("[tracing] Langfuse OTel exporter registered");
}

/**
 * Sends buffered spans. Await this before a serverless function returns, or
 * they are lost. Never throws: tracing must not fail the work it describes.
 */
export async function flushTracing(): Promise<void> {
  try {
    await shared.__langfuseSpanProcessor?.forceFlush();
  } catch (err) {
    logFailure("tracing: flush failed", err);
  }
}
