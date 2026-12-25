import { describe, expect, it, vi } from "vitest";

vi.mock("@mirrorverse/db", () => ({
  and: (...conditions: unknown[]) => conditions,
  eq: (column: string, value: string) => [column, value],
  schema: {
    chats: { id: "id", workspaceId: "workspace_id", userId: "user_id" },
  },
}));

import type { Database } from "@mirrorverse/db";

import { setChatModel } from "./repo";

describe("setChatModel", () => {
  it("only updates a chat the user owns in that workspace", async () => {
    const where = vi.fn(async () => undefined);
    const set = vi.fn(() => ({ where }));
    const db = { update: () => ({ set }) } as unknown as Database;

    await setChatModel(db, {
      chatId: "c1",
      workspaceId: "ws1",
      userId: "u1",
      model: "gpt-6-sol",
    });

    expect(set).toHaveBeenCalledWith({ model: "gpt-6-sol" });
    expect(where).toHaveBeenCalledWith([
      ["id", "c1"],
      ["workspace_id", "ws1"],
      ["user_id", "u1"],
    ]);
  });
});
