import { describe, expect, it } from "vitest";

import { DEFAULT_CHAT_MODEL } from "@/features/chat/config";

import { initialChatModel } from "./initial-model";

const reply = (model: string | null) => ({ role: "assistant", model });

describe("initialChatModel", () => {
  it("uses the model saved on the chat", () => {
    expect(
      initialChatModel({ chat: { model: "gpt-6-sol" }, messages: [reply("gpt-5-nano")] }),
    ).toBe("gpt-6-sol");
  });

  it("uses the latest reply's model when the saved one is not in the picker", () => {
    expect(
      initialChatModel({
        chat: { model: "claude-opus-4-7" },
        messages: [reply("gpt-5-nano"), reply("claude-sonnet-5-5"), { role: "user", model: null }],
      }),
    ).toBe("claude-sonnet-5-5");
  });

  it("falls back to the default", () => {
    expect(initialChatModel({ chat: null, messages: [] })).toBe(DEFAULT_CHAT_MODEL);
    expect(
      initialChatModel({ chat: { model: "claude-opus-4-7" }, messages: [reply("gpt-5")] }),
    ).toBe(DEFAULT_CHAT_MODEL);
  });
});
