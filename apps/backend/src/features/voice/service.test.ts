import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getActiveSubscription: vi.fn(),
  createAssistant: vi.fn(),
}));

vi.mock("@mirrorverse/db", () => ({
  eq: vi.fn(),
  schema: {
    workflows: { table: "workflows" },
    workflowVersions: { table: "versions" },
  },
}));
vi.mock("@mirrorverse/env/backend", () => ({
  env: { BACKEND_URL: "http://localhost" },
}));
vi.mock("../billing/repo", () => ({
  getActiveSubscription: mocks.getActiveSubscription,
}));
vi.mock("./compile", () => ({ compileToVapiAssistant: vi.fn() }));
vi.mock("./providers/vapi", () => ({ createAssistant: mocks.createAssistant }));
vi.mock("./providers/twilio", () => ({}));
vi.mock("./repo", () => ({
  getPhoneNumber: async () => ({ id: "p", voiceAgentId: null }),
}));

import type { Database } from "@mirrorverse/db";

import { voiceService } from "./service";

const rows: Record<string, unknown[]> = {
  workflows: [
    { id: "wf", workspaceId: "ws", kind: "voice-agent", currentVersionId: "v" },
  ],
  versions: [
    {
      id: "v",
      document: {
        nodes: [
          {
            id: "voice",
            type: "ai.voice_agent",
            params: { modelConnection: { model: "claude-opus-4-8" } },
          },
        ],
      },
    },
  ],
};
const db = {
  select: () => ({
    from: ({ table }: { table: string }) => ({
      where: () => ({ limit: async () => rows[table] }),
    }),
  }),
} as unknown as Database;

const activate = () =>
  voiceService.activate(
    { db, workspaceId: "ws", userId: "u" },
    { workflowId: "wf", phoneNumberId: "p" },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createAssistant.mockRejectedValue(new Error("reached Vapi"));
});

describe("voiceService.activate model access", () => {
  it("refuses a pro model on the free plan before calling Vapi", async () => {
    mocks.getActiveSubscription.mockResolvedValue({ plan: { id: "free" } });
    await expect(activate()).rejects.toThrow(/not available on the free plan/);
    expect(mocks.createAssistant).not.toHaveBeenCalled();
  });

  it("continues on a paid plan", async () => {
    mocks.getActiveSubscription.mockResolvedValue({ plan: { id: "pro" } });
    await expect(activate()).rejects.toThrow("reached Vapi");
  });
});
