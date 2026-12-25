import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

import { getModel, type ModelEntry } from "./registry";

export function resolveModel(modelId: string): LanguageModel {
  const { provider, openaiApi }: ModelEntry = getModel(modelId);
  switch (provider) {
    case "anthropic":
      return anthropic(modelId);
    case "openai":
      // GPT-6 needs the Responses API to use tools while reasoning. That API
      // ties messages in the history to their reasoning items, so replaying a
      // retried or edited chat can fail with "message provided without its
      // required reasoning item". sanitize-history drops the item ids that
      // cause this. Older models stay on Chat Completions, which has no such
      // constraint.
      return openaiApi === "responses" ? openai.responses(modelId) : openai.chat(modelId);
  }
}
