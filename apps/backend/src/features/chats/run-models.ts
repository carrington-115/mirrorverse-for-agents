import {
  isModelAllowed,
  isSupportedModel,
  MODEL_DEFAULTS,
} from "@mirrorverse/agent";

interface ChatModelRequest {
  /** Already checked against the registry. */
  readonly requestedModel: string | undefined;
  readonly requestedBuilderModel: string | undefined;
  readonly storedModel: string;
  readonly planId: string | null | undefined;
}

export type ChatRunModels =
  | { readonly ok: true; readonly model: string; readonly builderModel: string }
  | { readonly ok: false; readonly blockedModel: string };

/**
 * Picks the models for a chat turn. A model the user asked for is refused when
 * their plan lacks it; a model merely stored on the chat (for example from
 * before a downgrade) falls back to the default so the chat keeps working.
 */
export function selectChatRunModels(request: ChatModelRequest): ChatRunModels {
  const { requestedModel, storedModel, planId } = request;
  const requestedBuilderModel =
    request.requestedBuilderModel &&
    isSupportedModel(request.requestedBuilderModel)
      ? request.requestedBuilderModel
      : undefined;

  for (const modelId of [requestedModel, requestedBuilderModel]) {
    if (modelId && !isModelAllowed(modelId, planId))
      return { ok: false, blockedModel: modelId };
  }

  const canUseStored =
    isSupportedModel(storedModel) && isModelAllowed(storedModel, planId);
  const model =
    requestedModel ?? (canUseStored ? storedModel : MODEL_DEFAULTS.chat);
  // Default the builder to whatever model the user picked for the chat, so
  // their pick actually controls cost.
  return { ok: true, model, builderModel: requestedBuilderModel ?? model };
}
