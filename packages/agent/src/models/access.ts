import { findModel, MODEL_DEFAULTS, providerForModel } from "./registry";

const FREE_PLAN_ID = "free";

/**
 * Whether a plan may use a model. Free workspaces get an allow-list: only
 * registered free-tier models. Paid plans may use any model; an unknown id is
 * rejected later, when it is resolved.
 */
export function isModelAllowed(modelId: string, planId: string | null | undefined): boolean {
  if ((planId ?? FREE_PLAN_ID) !== FREE_PLAN_ID) return true;
  return findModel(modelId)?.tier === "free";
}

interface ModelNode {
  readonly id: string;
  readonly type: string;
  readonly params: Readonly<Record<string, unknown>>;
}

export interface NodeModel {
  readonly nodeId: string;
  readonly modelId: string;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function nodeModelId(node: ModelNode): string | null {
  const model =
    node.type === "ai.language_model"
      ? node.params.model
      : node.type === "ai.voice_agent"
        ? asRecord(node.params.modelConnection).model
        : null;
  return typeof model === "string" && model.length > 0 ? model : null;
}

/** Every LLM a workflow's nodes ask for. */
export function listNodeModels(nodes: readonly ModelNode[]): NodeModel[] {
  return nodes.flatMap((node) => {
    const modelId = nodeModelId(node);
    return modelId ? [{ nodeId: node.id, modelId }] : [];
  });
}

/** Swaps models the plan can't use for the default model of that node type. */
export function replaceDisallowedModels<T extends ModelNode>(
  nodes: readonly T[],
  isAllowed: (modelId: string) => boolean,
): { nodes: T[]; replaced: (NodeModel & { readonly replacement: string })[] } {
  const replaced: (NodeModel & { readonly replacement: string })[] = [];
  const next = nodes.map((node) => {
    const modelId = nodeModelId(node);
    if (!modelId || isAllowed(modelId)) return node;

    const isVoice = node.type === "ai.voice_agent";
    const replacement = isVoice ? MODEL_DEFAULTS.voiceAgent : MODEL_DEFAULTS.agentNode;
    const selection = { model: replacement, provider: providerForModel(replacement) };
    replaced.push({ nodeId: node.id, modelId, replacement });
    return {
      ...node,
      params: isVoice
        ? {
            ...node.params,
            modelConnection: { ...asRecord(node.params.modelConnection), ...selection },
          }
        : { ...node.params, ...selection },
    };
  });
  return { nodes: next, replaced };
}
