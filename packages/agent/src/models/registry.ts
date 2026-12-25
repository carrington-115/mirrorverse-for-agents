// Single source of truth for every LLM the product can call: ids, plan tier,
// request capabilities and prices. Pure data with no SDK imports, so client
// components can import it through "@mirrorverse/agent/models".
//
// Hardcoded model ids anywhere else are rejected by the `no-restricted-syntax`
// rule in packages/eslint-config/base.js.

export type ModelProvider = "anthropic" | "openai";
export type ModelTier = "free" | "pro";
/** `active` models are offered in pickers; `legacy` ones only resolve and bill. */
export type ModelStatus = "active" | "legacy";
/**
 * How a model accepts a thinking request:
 * - `adaptive`: `thinking: { type: "adaptive" }` plus an effort level
 * - `budget`: `thinking: { type: "enabled", budgetTokens }`
 * - `none`: no thinking option is sent
 */
export type ModelThinking = "adaptive" | "budget" | "none";

/** USD per 1M tokens. */
export interface ModelPricePerMillionTokens {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface ModelEntry {
  readonly id: string;
  readonly name: string;
  readonly provider: ModelProvider;
  readonly tier: ModelTier;
  readonly status: ModelStatus;
  readonly thinking: ModelThinking;
  /** Whether the API accepts a non-default temperature when thinking is off. */
  readonly supportsTemperature: boolean;
  /** Reasons even when the request doesn't ask it to. */
  readonly alwaysReasons?: boolean;
  /** Which OpenAI API to call; Chat Completions when unset. */
  readonly openaiApi?: "responses";
  /** Set only where the limit is below what we request. */
  readonly maxOutputTokens?: number;
  /** Offered in the voice-agent picker. Needs a `vapiId`. */
  readonly voice?: boolean;
  /**
   * The id Vapi's API accepts for this model. Voice agents run on Vapi rather
   * than our own runtime; a model without one can't be used for them.
   */
  readonly vapiId?: string;
  readonly price: ModelPricePerMillionTokens;
}

export const MODEL_REGISTRY = [
  {
    // Billed at the <=100k-token prompt rate; prompts above 100k cost 5x more.
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    provider: "anthropic",
    tier: "free",
    status: "active",
    thinking: "adaptive",
    supportsTemperature: false,
    alwaysReasons: true,
    price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  },
  {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    provider: "anthropic",
    tier: "free",
    status: "active",
    thinking: "adaptive",
    supportsTemperature: false,
    alwaysReasons: true,
    price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  },
  {
    id: "claude-opus-4-8",
    name: "Claude Opus 4.8",
    provider: "anthropic",
    tier: "pro",
    status: "active",
    thinking: "adaptive",
    supportsTemperature: false,
    price: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  },
  {
    id: "claude-opus-5-5",
    name: "Claude Opus 5.5",
    provider: "anthropic",
    tier: "pro",
    status: "active",
    thinking: "adaptive",
    supportsTemperature: false,
    alwaysReasons: true,
    price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  },
  {
    id: "claude-fable-5-1",
    name: "Claude Fable 5.1",
    provider: "anthropic",
    tier: "pro",
    status: "active",
    thinking: "adaptive",
    supportsTemperature: false,
    alwaysReasons: true,
    price: { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  },
  {
    id: "gpt-5-nano",
    name: "GPT-5 nano",
    provider: "openai",
    tier: "free",
    status: "active",
    thinking: "none",
    supportsTemperature: false,
    alwaysReasons: true,
    vapiId: "gpt-5-nano",
    price: { input: 0.05, output: 0.4, cacheRead: 0.005, cacheWrite: 0.05 },
  },
  {
    id: "gpt-6-luna",
    name: "GPT-6 Luna",
    provider: "openai",
    tier: "free",
    status: "active",
    thinking: "none",
    supportsTemperature: false,
    alwaysReasons: true,
    openaiApi: "responses",
    price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.1 },
  },
  {
    id: "gpt-6-sol",
    name: "GPT-6 Sol",
    provider: "openai",
    tier: "pro",
    status: "active",
    thinking: "none",
    supportsTemperature: false,
    alwaysReasons: true,
    openaiApi: "responses",
    price: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2 },
  },
  {
    id: "gpt-6.1-sol",
    name: "GPT-6.1 Sol",
    provider: "openai",
    tier: "pro",
    status: "active",
    thinking: "none",
    supportsTemperature: false,
    alwaysReasons: true,
    openaiApi: "responses",
    price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2 },
  },
  {
    id: "gpt-6-astra",
    name: "GPT-6 Astra",
    provider: "openai",
    tier: "pro",
    status: "active",
    thinking: "none",
    supportsTemperature: false,
    alwaysReasons: true,
    openaiApi: "responses",
    price: { input: 10, output: 50, cacheRead: 1, cacheWrite: 10 },
  },

  // Legacy: kept so existing chats, workflows and voice agents still resolve
  // and bill at the right price.
  {
    id: "claude-haiku-4-5",
    name: "Claude Haiku 4.5",
    provider: "anthropic",
    tier: "free",
    status: "legacy",
    thinking: "budget",
    supportsTemperature: true,
    voice: true,
    vapiId: "claude-haiku-4-5-20251001",
    price: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  },
  {
    // Retired on the Claude API; kept so past usage still prices correctly.
    id: "claude-sonnet-4-5",
    name: "Claude Sonnet 4.5",
    provider: "anthropic",
    tier: "pro",
    status: "legacy",
    thinking: "budget",
    supportsTemperature: true,
    price: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  },
  {
    // Also accepts a token budget, but Anthropic has deprecated that form.
    id: "claude-sonnet-4-6",
    name: "Claude Sonnet 4.6",
    provider: "anthropic",
    tier: "pro",
    status: "legacy",
    thinking: "adaptive",
    supportsTemperature: true,
    voice: true,
    vapiId: "claude-sonnet-4-6",
    price: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  },
  {
    id: "claude-opus-4-5",
    name: "Claude Opus 4.5",
    provider: "anthropic",
    tier: "pro",
    status: "legacy",
    thinking: "budget",
    supportsTemperature: true,
    vapiId: "claude-opus-4-5-20251101",
    price: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  },
  {
    id: "claude-opus-4-6",
    name: "Claude Opus 4.6",
    provider: "anthropic",
    tier: "pro",
    status: "legacy",
    thinking: "adaptive",
    supportsTemperature: true,
    voice: true,
    vapiId: "claude-opus-4-6",
    price: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  },
  {
    id: "claude-opus-4-7",
    name: "Claude Opus 4.7",
    provider: "anthropic",
    tier: "pro",
    status: "legacy",
    thinking: "adaptive",
    supportsTemperature: false,
    price: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  },
  {
    id: "gpt-5",
    name: "GPT-5",
    provider: "openai",
    tier: "pro",
    status: "legacy",
    thinking: "none",
    supportsTemperature: false,
    alwaysReasons: true,
    vapiId: "gpt-5",
    price: { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  },
  {
    id: "gpt-5-mini",
    name: "GPT-5 mini",
    provider: "openai",
    tier: "free",
    status: "legacy",
    thinking: "none",
    supportsTemperature: false,
    alwaysReasons: true,
    vapiId: "gpt-5-mini",
    price: { input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0.25 },
  },
  {
    id: "gpt-4o",
    name: "GPT-4o",
    provider: "openai",
    tier: "pro",
    status: "legacy",
    thinking: "none",
    supportsTemperature: true,
    maxOutputTokens: 16_384,
    voice: true,
    vapiId: "gpt-4o",
    price: { input: 2.5, output: 10, cacheRead: 1.25, cacheWrite: 2.5 },
  },
  {
    id: "gpt-4o-mini",
    name: "GPT-4o mini",
    provider: "openai",
    tier: "pro",
    status: "legacy",
    thinking: "none",
    supportsTemperature: true,
    maxOutputTokens: 16_384,
    voice: true,
    vapiId: "gpt-4o-mini",
    price: { input: 0.15, output: 0.6, cacheRead: 0.075, cacheWrite: 0.15 },
  },
] as const satisfies readonly ModelEntry[];

type RegisteredModel = (typeof MODEL_REGISTRY)[number];
type ActiveModel = Extract<RegisteredModel, { status: "active" }>;
export type ModelId = RegisteredModel["id"];
export type ActiveModelId = ActiveModel["id"];

/** The model each part of the product uses when nothing else was chosen. */
export const MODEL_DEFAULTS = {
  /** Preselected in the chat picker, and stored on chats created without a pick. */
  chat: "gpt-5-nano",
  /** Orchestrator loop when the caller passes no model. */
  orchestrator: "claude-sonnet-5-5",
  /** Workflow document builder when the caller passes no model. */
  builder: "claude-sonnet-5-5",
  title: "claude-haiku-4-5",
  /** `ai.language_model` nodes, and agents with no model wired in. */
  agentNode: "claude-haiku-4-5",
  voiceAgent: "claude-haiku-4-5",
  /** OCR and description of images during knowledge-base ingest. */
  vision: "gpt-4o-mini",
} as const satisfies Record<string, ModelId>;

export class UnknownModelError extends Error {
  readonly modelId: string;

  constructor(modelId: string) {
    super(`Unknown model id: ${modelId}`);
    this.name = "UnknownModelError";
    this.modelId = modelId;
  }
}

const MODELS_BY_ID: ReadonlyMap<string, ModelEntry> = new Map(
  MODEL_REGISTRY.map((entry) => [entry.id, entry]),
);

/** Looks a model up by id, ignoring a trailing -YYYYMMDD snapshot suffix. */
export function findModel(modelId: string): ModelEntry | undefined {
  return MODELS_BY_ID.get(modelId.replace(/-\d{8}$/, ""));
}

export function getModel(modelId: string): ModelEntry {
  const entry = findModel(modelId);
  if (!entry) throw new UnknownModelError(modelId);
  return entry;
}

export function isSupportedModel(modelId: string): boolean {
  return findModel(modelId) !== undefined;
}

export function isProOnlyModel(modelId: string): boolean {
  return findModel(modelId)?.tier === "pro";
}

export function providerForModel(modelId: string): ModelProvider {
  return getModel(modelId).provider;
}

export function getModelPrice(modelId: string): ModelPricePerMillionTokens {
  return getModel(modelId).price;
}

function isActive(entry: RegisteredModel): entry is ActiveModel {
  return entry.status === "active";
}

/** Models offered in the chat and agent-node pickers, in display order. */
export const ACTIVE_MODELS: readonly ActiveModel[] = MODEL_REGISTRY.filter(isActive);

/** Models offered for voice agents. */
export const VOICE_MODELS: readonly ModelEntry[] = MODEL_REGISTRY.filter(
  (entry: ModelEntry) => entry.voice === true,
);
