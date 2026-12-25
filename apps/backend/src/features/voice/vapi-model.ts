import { VOICE_MODELS, findModel } from "@mirrorverse/agent/models";

import { appError, ErrCode } from "../../lib/errors";

/** Maps a stored model id to what Vapi accepts, or throws a typed error. */
export function resolveVapiModel(modelId: string): {
  provider: "anthropic" | "openai";
  model: string;
} {
  const entry = findModel(modelId);
  if (!entry?.vapiId) {
    const supportedModels = VOICE_MODELS.map((m) => m.id);
    const names = VOICE_MODELS.map((m) => m.name).join(", ");
    throw appError(
      ErrCode.BadInput,
      `${entry?.name ?? `"${modelId}"`} can't be used for voice agents. Choose one of: ${names}.`,
      { reason: "unsupported_voice_model", modelId, supportedModels },
    );
  }
  return { provider: entry.provider, model: entry.vapiId };
}
