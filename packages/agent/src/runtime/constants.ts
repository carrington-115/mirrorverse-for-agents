import { MODEL_DEFAULTS } from "../models/registry";

export const LOG_PREFIX = "[mirrorpilot]";

export const DEFAULT_MIRRORPILOT_MODEL = MODEL_DEFAULTS.orchestrator;

export const DEFAULT_MAX_STEPS = 8;

// Hard per-execution token ceiling. Prevents runaway loops from exhausting
// quota in a single chat turn regardless of step count.
export const DEFAULT_MAX_TOKENS = 32_000;
