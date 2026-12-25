import { getModel, type ModelEntry } from "./registry";

const THINKING_BUDGET_TOKENS = 8000;
// "high" keeps the orchestrator's reasoning strong without forcing the maximum
// spend of "xhigh"/"max".
const ADAPTIVE_THINKING_EFFORT = "high" as const;
// Reasoning counts towards the output limit, so a model that always reasons
// could use up a small limit before it writes any answer.
const REASONING_HEADROOM_TOKENS = 8000;

interface RequestSettings {
  /** Limit for the visible answer. */
  readonly maxOutputTokens: number;
  /** Dropped for models that reject it. */
  readonly temperature?: number;
  /** Ask for visible thinking, on models where it is optional. */
  readonly thinking?: boolean;
}

function anthropicOptions({ thinking }: ModelEntry) {
  return {
    anthropic: {
      cacheControl: { type: "ephemeral" as const },
      ...(thinking === "adaptive"
        ? {
            thinking: { type: "adaptive" as const, display: "summarized" as const },
            effort: ADAPTIVE_THINKING_EFFORT,
          }
        : { thinking: { type: "enabled" as const, budgetTokens: THINKING_BUDGET_TOKENS } }),
      // Replays thinking blocks within the live multi-step turn, so thinking →
      // tool_use ordering stays valid. Earlier turns are stripped in
      // sanitize-history.
      sendReasoning: true,
    },
  };
}

// The installed SDK doesn't recognise GPT-6, and without `forceReasoning` it
// would send the parameters of a non-reasoning model. `store: false` makes it
// send the full history rather than references to items stored at OpenAI, which
// break when the user retries or edits a message.
const OPENAI_RESPONSES_OPTIONS = { openai: { forceReasoning: true, store: false } };

/**
 * The settings a model accepts, ready to spread into `generateText` or
 * `streamText`. Every call that lets the user choose the model should use this
 * rather than passing `temperature` or `maxOutputTokens` directly.
 */
export function buildRequestOptions(modelId: string, settings: RequestSettings) {
  const model: ModelEntry = getModel(modelId);
  const thinking = settings.thinking === true && model.provider === "anthropic";
  const maxOutputTokens =
    settings.maxOutputTokens + (model.alwaysReasons ? REASONING_HEADROOM_TOKENS : 0);
  const providerOptions = thinking
    ? anthropicOptions(model)
    : model.openaiApi === "responses"
      ? OPENAI_RESPONSES_OPTIONS
      : undefined;

  return {
    maxOutputTokens: Math.min(maxOutputTokens, model.maxOutputTokens ?? Infinity),
    ...(settings.temperature !== undefined &&
      model.supportsTemperature &&
      !thinking && { temperature: settings.temperature }),
    ...(providerOptions && { providerOptions }),
  };
}
