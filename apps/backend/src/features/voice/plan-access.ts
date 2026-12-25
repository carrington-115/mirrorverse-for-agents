import type { Database } from "@mirrorverse/db";

import { appError, ErrCode } from "../../lib/errors";
import {
  countPhoneNumbers,
  countVoiceAgents,
  getActiveSubscription,
} from "../billing/repo";

/** Throws `PlanLimitReached` if the plan has no room for another number. */
export async function assertCanBuyNumber(
  db: Database,
  workspaceId: string,
): Promise<void> {
  const sub = await getActiveSubscription(db, workspaceId);
  const limit = sub?.plan.limits.maxPhoneNumbers ?? null;
  if (limit === null) return;
  if ((await countPhoneNumbers(db, workspaceId)) >= limit) {
    throw appError(
      ErrCode.PlanLimitReached,
      "Phone number limit reached. Please upgrade your plan.",
    );
  }
}

/**
 * Throws `PlanLimitReached` if the plan excludes voice agents or is full.
 * `existing` is the workflow's current agent: while enabled it already counts
 * towards the limit, so updating it needs no free slot.
 */
export async function assertCanUseVoiceAgent(
  db: Database,
  workspaceId: string,
  existing: { readonly enabled: boolean } | null,
): Promise<void> {
  const sub = await getActiveSubscription(db, workspaceId);
  if (sub?.plan.features.voiceAgents === false) {
    throw appError(
      ErrCode.PlanLimitReached,
      "Voice agents are not available on your current plan. Please upgrade.",
    );
  }
  const limit = sub?.plan.limits.maxVoiceAgents ?? null;
  if (limit === null || existing?.enabled) return;
  if ((await countVoiceAgents(db, workspaceId)) >= limit) {
    throw appError(
      ErrCode.PlanLimitReached,
      "Voice agent limit reached. Please upgrade your plan.",
    );
  }
}
