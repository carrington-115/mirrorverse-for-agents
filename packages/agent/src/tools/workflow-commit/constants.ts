import type { WorkflowStatus } from "@mirrorverse/types";

import { MODEL_DEFAULTS } from "../../models/registry";

export const WORKFLOW_COMMIT_TOOL_NAME = "workflow_commit";

export const LOG_PREFIX = "[workflow_commit]";

export const WORKFLOW_KINDS = ["automation", "voice-agent", "chat-agent", "code"] as const;

export type WorkflowKind = (typeof WORKFLOW_KINDS)[number];

export const MAX_BUILDER_ATTEMPTS = 3;
export const MAX_BUILDER_STEPS = 80;
// Per step. Without it the SDK allows only 4096 for models it does not know.
export const MAX_BUILDER_OUTPUT_TOKENS = 16_000;

export const DEFAULT_BUILDER_MODEL = MODEL_DEFAULTS.builder;

export const INITIAL_WORKFLOW_STATUS: WorkflowStatus = "draft";
export const INITIAL_VERSION_NUMBER = 1;

export const MAX_SUMMARY_LENGTH = 500;
export const MAX_INTENT_LENGTH = 8000;
export const MAX_TITLE_LENGTH = 200;
export const MAX_ERROR_MESSAGE_LENGTH = 800;
