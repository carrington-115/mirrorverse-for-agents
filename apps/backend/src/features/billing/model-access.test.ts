import { beforeEach, describe, expect, it, vi } from "vitest";

const { getActiveSubscription } = vi.hoisted(() => ({
  getActiveSubscription: vi.fn(),
}));
vi.mock("./repo", () => ({ getActiveSubscription }));

import type { Database } from "@mirrorverse/db";

import {
  appCodeFromCause,
  appDetailsFromCause,
  ErrCode,
} from "../../lib/errors";
import {
  assertDocumentModelsAllowed,
  assertModelAllowed,
} from "./model-access";

const db = {} as Database;
const lm = (model: string) => ({
  nodes: [{ id: "lm", type: "ai.language_model", params: { model } }],
});

beforeEach(() => getActiveSubscription.mockReset());

describe("model access", () => {
  it("skips the plan lookup when every model is free", async () => {
    await assertDocumentModelsAllowed(db, "ws", lm("claude-haiku-4-5"));
    expect(getActiveSubscription).not.toHaveBeenCalled();
  });

  it.each([null, { plan: { id: "free" } }])(
    "rejects a pro model without a paid plan",
    async (subscription) => {
      getActiveSubscription.mockResolvedValue(subscription);
      const err: unknown = await assertDocumentModelsAllowed(
        db,
        "ws",
        lm("claude-opus-4-7"),
      ).catch((e: unknown) => e);
      const { cause } = err as Error;
      expect(appCodeFromCause(cause)).toBe(ErrCode.ModelNotAllowed);
      expect(appDetailsFromCause(cause)).toEqual({
        models: [{ nodeId: "lm", modelId: "claude-opus-4-7" }],
      });
    },
  );

  it("allows a pro model on a paid plan", async () => {
    getActiveSubscription.mockResolvedValue({ plan: { id: "starter" } });
    await expect(
      assertModelAllowed(db, "ws", {
        nodeId: "lm",
        modelId: "claude-opus-4-7",
      }),
    ).resolves.toBeUndefined();
  });
});
