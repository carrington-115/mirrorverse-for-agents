import { getModel } from "../models/registry";

import { ANTHROPIC_ADAPTIVE_THINKING_EFFORT, ANTHROPIC_THINKING_BUDGET_TOKENS } from "./constants";

export function buildProviderOptions(modelId: string) {
  const { provider, thinking } = getModel(modelId);
  if (provider !== "anthropic") return undefined;

  // Thinking is enabled so the model's real reasoning surfaces in the
  // chain-of-thought timeline alongside our builder narration. `sendReasoning`
  // replays thinking blocks within the live multi-step turn so thinking →
  // tool_use ordering stays valid (prior-turn reasoning is stripped from
  // history in sanitize-history, so this only affects the in-flight turn).
  //
  // Models from Opus 4.7 on reject the legacy `enabled` + `budget_tokens` form
  // and the 4.5 generation rejects `adaptive`, so the registry records which
  // form each model takes.
  const thinkingOptions =
    thinking === "adaptive"
      ? {
          thinking: { type: "adaptive", display: "summarized" as const },
          effort: ANTHROPIC_ADAPTIVE_THINKING_EFFORT,
        }
      : {
          thinking: {
            type: "enabled" as const,
            budgetTokens: ANTHROPIC_THINKING_BUDGET_TOKENS,
          },
        };

  return {
    anthropic: {
      cacheControl: { type: "ephemeral" as const },
      ...thinkingOptions,
      sendReasoning: true,
    },
  };
}
