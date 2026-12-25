import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { forceFlush, register } = vi.hoisted(() => ({
  forceFlush: vi.fn(),
  register: vi.fn(),
}));
vi.mock("@langfuse/otel", () => ({
  LangfuseSpanProcessor: class {
    forceFlush = forceFlush;
  },
}));
vi.mock("@opentelemetry/sdk-trace-node", () => ({
  NodeTracerProvider: class {
    register = register;
  },
}));

const shared = globalThis as { __langfuseSpanProcessor?: unknown };

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  delete shared.__langfuseSpanProcessor;
  vi.stubEnv("LANGFUSE_SECRET_KEY", "test");
  vi.stubEnv("LANGFUSE_PUBLIC_KEY", "test");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  delete shared.__langfuseSpanProcessor;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("tracing", () => {
  it("registers once, and every copy of the module flushes it", async () => {
    await import("../tracing");
    vi.resetModules();
    const { flushTracing } = await import("../tracing");
    await flushTracing();
    expect(register).toHaveBeenCalledOnce();
    expect(forceFlush).toHaveBeenCalledOnce();
  });

  it("logs a failed flush instead of throwing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    forceFlush.mockRejectedValue(new Error("unreachable"));
    const { flushTracing } = await import("../tracing");
    await expect(flushTracing()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
  });

  it("does nothing without Langfuse keys", async () => {
    vi.stubEnv("LANGFUSE_SECRET_KEY", "");
    const { flushTracing } = await import("../tracing");
    await flushTracing();
    expect(register).not.toHaveBeenCalled();
    expect(forceFlush).not.toHaveBeenCalled();
  });
});
