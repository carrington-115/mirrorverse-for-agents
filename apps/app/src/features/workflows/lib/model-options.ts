import { ACTIVE_MODELS, VOICE_MODELS, findModel, type ModelEntry } from "@mirrorverse/agent/models";

export interface ModelSelectOption {
  readonly value: string;
  readonly label: string;
  readonly pro: boolean;
}

function toOption(model: ModelEntry): ModelSelectOption {
  return { value: model.id, label: model.name, pro: model.tier === "pro" };
}

// A saved node may use a model that is no longer offered. Keep it in the list
// so the select shows what is stored instead of rendering blank.
function withCurrent(models: readonly ModelEntry[], current: string): readonly ModelSelectOption[] {
  const options = models.map(toOption);
  if (options.some((option) => option.value === current)) return options;

  const saved = findModel(current);
  return [
    {
      value: current,
      label: saved?.name ?? `${current} (unsupported)`,
      pro: saved?.tier === "pro",
    },
    ...options,
  ];
}

export function agentModelOptions(current: string): readonly ModelSelectOption[] {
  return withCurrent(ACTIVE_MODELS, current);
}

export function voiceModelOptions(current: string): readonly ModelSelectOption[] {
  return withCurrent(VOICE_MODELS, current);
}
