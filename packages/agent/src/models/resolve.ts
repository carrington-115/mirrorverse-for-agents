import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

import { providerForModel } from "./registry";

export function resolveModel(modelId: string): LanguageModel {
  const provider = providerForModel(modelId);
  switch (provider) {
    case "anthropic":
      return anthropic(modelId);
    case "openai":
      // Use Chat Completions API instead of the Responses API. The Responses
      // API ties reasoning items to message items in conversation history, so
      // replaying history after retry/edit (where we drop the prior assistant
      // turn) fails with "message provided without its required reasoning
      // item". Chat Completions has no such pairing constraint.
      return openai.chat(modelId);
  }
}
