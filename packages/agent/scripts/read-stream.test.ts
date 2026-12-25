import { describe, expect, it } from "vitest";

import { readStream } from "./read-stream";

const sse = (...chunks: object[]) =>
  [...chunks.map((c) => `data: ${JSON.stringify(c)}`), "data: [DONE]"].join("\n\n");

describe("readStream", () => {
  it("collects tool calls and text", () => {
    expect(
      readStream(
        sse(
          { type: "tool-input-available", toolName: "lookup_order" },
          { type: "text-delta", delta: "It " },
          { type: "text-delta", delta: "shipped" },
        ),
      ),
    ).toEqual({ calledTools: ["lookup_order"], text: "It shipped", error: null });
  });

  it("reports the first error", () => {
    expect(readStream(sse({ type: "error", errorText: "400 bad request" })).error).toBe(
      "400 bad request",
    );
  });
});
