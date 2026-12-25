import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { sanitizeToolCallHistory } from "./sanitize-history";

describe("sanitizeToolCallHistory", () => {
  it("keeps only plain assistant text from earlier turns", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "hi" },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "hmm" },
          { type: "text", text: "hello", providerOptions: { openai: { itemId: "msg_1" } } },
          { type: "tool-call", toolCallId: "t", toolName: "x", input: {} },
        ],
      },
      { role: "tool", content: [] },
    ];
    expect(sanitizeToolCallHistory(messages)).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: [{ type: "text", text: "hello" }] },
    ]);
  });
});
