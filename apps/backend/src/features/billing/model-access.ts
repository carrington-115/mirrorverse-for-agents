import type { Database } from "@mirrorverse/db";
import {
  findModel,
  isModelAllowed,
  listNodeModels,
  type NodeModel,
} from "@mirrorverse/agent";
import type { WorkflowNode } from "@mirrorverse/types";

import { appError, ErrCode } from "../../lib/errors";
import { getActiveSubscription } from "./repo";

export function modelNotAllowedMessage(modelId: string): string {
  const name = findModel(modelId)?.name ?? modelId;
  return `${name} is not available on the free plan. Upgrade to use it, or choose another model.`;
}

async function assertAllowed(
  db: Database,
  workspaceId: string,
  models: readonly NodeModel[],
): Promise<void> {
  // Free models work on every plan, so most calls need no plan lookup.
  if (models.every((m) => isModelAllowed(m.modelId, "free"))) return;

  const planId = (await getActiveSubscription(db, workspaceId))?.plan.id;
  const blocked = models.filter((m) => !isModelAllowed(m.modelId, planId));
  const [first] = blocked;
  if (first) {
    throw appError(
      ErrCode.ModelNotAllowed,
      modelNotAllowedMessage(first.modelId),
      { models: blocked },
    );
  }
}

/** Throws `ModelNotAllowed` unless the workspace's plan includes the model. */
export function assertModelAllowed(
  db: Database,
  workspaceId: string,
  model: NodeModel,
): Promise<void> {
  return assertAllowed(db, workspaceId, [model]);
}

/** Throws `ModelNotAllowed` if any node uses a model outside the plan. */
export function assertDocumentModelsAllowed(
  db: Database,
  workspaceId: string,
  document: {
    readonly nodes: readonly Pick<WorkflowNode, "id" | "type" | "params">[];
  },
): Promise<void> {
  return assertAllowed(db, workspaceId, listNodeModels(document.nodes));
}
