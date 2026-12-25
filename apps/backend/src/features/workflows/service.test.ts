import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getActiveSubscription: vi.fn(),
  send: vi.fn(),
  saveWorkflowVersionForWorkspace: vi.fn(),
  markWorkflowDeployed: vi.fn(),
}));

const version = {
  id: "v",
  versionNumber: 1,
  document: {
    name: "wf",
    nodes: [
      { id: "t", type: "trigger.manual", params: {} },
      {
        id: "lm",
        type: "ai.language_model",
        params: { model: "claude-opus-4-7" },
      },
    ],
    connections: [],
  },
};

vi.mock("../billing/repo", () => ({
  getActiveSubscription: mocks.getActiveSubscription,
}));
vi.mock("../inngest/client", () => ({ inngest: { send: mocks.send } }));
vi.mock("../inngest/events", () => ({
  workflowExecuteEvent: { create: (data: unknown) => ({ data }) },
}));
vi.mock("../webhooks/webhook-endpoints-repo", () => ({
  disableStaleEndpoints: vi.fn(),
  listSlugsTakenByOtherWorkflows: vi.fn(),
}));
vi.mock("./deploy-validation", () => ({ validateDeployDocument: () => [] }));
vi.mock("./repo", () => ({
  getWorkflowForWorkspace: async () => ({
    id: "wf",
    kind: "automation",
    status: "active",
    deployedVersionId: "v",
  }),
  getLatestVersion: async () => version,
  getVersionById: async () => version,
  getVersionByNumber: async () => version,
  listConnectedAppSlugs: vi.fn(),
  listEnvVarNames: vi.fn(),
  markWorkflowDeployed: mocks.markWorkflowDeployed,
  saveWorkflowVersionForWorkspace: mocks.saveWorkflowVersionForWorkspace,
}));

import type { Database } from "@mirrorverse/db";

import { workflowsService } from "./service";

const ctx = { db: {} as Database, workspaceId: "ws", userId: "u" };
const document = {
  ...version.document,
  nodes: version.document.nodes.map((n) => ({
    ...n,
    position: { x: 0, y: 0 },
  })),
};

const entryPoints: [string, () => Promise<unknown>][] = [
  [
    "saveVersion",
    () => workflowsService.saveVersion(ctx, { workflowId: "wf", document }),
  ],
  ["activate", () => workflowsService.activate(ctx, { workflowId: "wf" })],
  [
    "deployVersion",
    () =>
      workflowsService.deployVersion(ctx, {
        workflowId: "wf",
        versionNumber: 1,
      }),
  ],
  ["restart", () => workflowsService.restart(ctx, { workflowId: "wf" })],
  ["run", () => workflowsService.run(ctx, { workflowId: "wf" })],
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.saveWorkflowVersionForWorkspace.mockResolvedValue({
    id: "v2",
    versionNumber: 2,
  });
});

describe("workflow model access", () => {
  it.each(entryPoints)(
    "%s refuses a pro model on the free plan",
    async (_, call) => {
      mocks.getActiveSubscription.mockResolvedValue({ plan: { id: "free" } });
      await expect(call()).rejects.toThrow(/not available on the free plan/);
      expect(mocks.saveWorkflowVersionForWorkspace).not.toHaveBeenCalled();
      expect(mocks.markWorkflowDeployed).not.toHaveBeenCalled();
      expect(mocks.send).not.toHaveBeenCalled();
    },
  );

  it.each(entryPoints)(
    "%s allows a pro model on a paid plan",
    async (_, call) => {
      mocks.getActiveSubscription.mockResolvedValue({ plan: { id: "pro" } });
      await expect(call()).resolves.toBeDefined();
    },
  );
});
