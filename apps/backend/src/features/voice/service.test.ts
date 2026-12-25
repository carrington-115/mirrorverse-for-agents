import { beforeEach, describe, expect, it, vi } from "vitest";

const vapi = vi.hoisted(() => ({
  createAssistant: vi.fn(),
  updateAssistant: vi.fn(),
  deleteAssistant: vi.fn(),
  bindAssistantToNumber: vi.fn(),
}));
const repo = vi.hoisted(() => ({
  getVoiceAgentByWorkflow: vi.fn(),
  getPhoneNumber: vi.fn(),
  insertVoiceAgent: vi.fn(),
  updateVoiceAgent: vi.fn(),
  updatePhoneNumber: vi.fn(),
  listNumbersForAgent: vi.fn(),
}));
const billing = vi.hoisted(() => ({
  getActiveSubscription: vi.fn(),
  countVoiceAgents: vi.fn(),
  countPhoneNumbers: vi.fn(),
}));
const mocks = vi.hoisted(() => ({
  markWorkflowDeployed: vi.fn(),
  loadTwilioCreds: vi.fn(),
}));

vi.mock("@mirrorverse/db", () => ({
  eq: vi.fn(),
  schema: {
    workflows: { table: "workflows" },
    workflowVersions: { table: "versions" },
    usageEvents: { table: "usage" },
  },
}));
vi.mock("@mirrorverse/env/backend", () => ({
  env: { BACKEND_URL: "http://localhost" },
}));
vi.mock("../billing/repo", () => billing);
vi.mock("../workflows/repo", () => ({
  markWorkflowDeployed: mocks.markWorkflowDeployed,
}));
vi.mock("./providers/vapi", () => vapi);
vi.mock("./providers/twilio", () => ({
  loadTwilioCreds: mocks.loadTwilioCreds,
}));
vi.mock("./repo", () => repo);

import type { Database } from "@mirrorverse/db";

import { voiceService } from "./service";

const usage = vi.fn();

function makeDb(model: string): Database {
  const rows: Record<string, unknown[]> = {
    workflows: [
      {
        id: "wf",
        name: "Front desk",
        workspaceId: "ws",
        kind: "voice-agent",
        currentVersionId: "v2",
      },
    ],
    versions: [version(model)],
  };
  return {
    select: () => ({
      from: ({ table }: { table: string }) => ({
        where: () => ({ limit: async () => rows[table] }),
      }),
    }),
    insert: () => ({
      values: (row: unknown) => {
        usage(row);
        return { onConflictDoNothing: async () => undefined };
      },
    }),
  } as unknown as Database;
}

function version(model: string) {
  return {
    id: "v2",
    document: {
      nodes: [
        {
          id: "voice",
          type: "ai.voice_agent",
          params: {
            direction: "inbound",
            firstMessage: "Hi",
            endCallPhrases: ["bye"],
            maxDurationSec: 300,
            modelConnection: {
              provider: "anthropic",
              model,
              systemPrompt: "Help.",
            },
            toolsEndpoint: { tools: [], serverUrl: "" },
            voiceEntry: { provider: "elevenlabs", voiceId: "v", model: "m" },
          },
        },
      ],
      connections: [],
    },
  };
}

const ctx = (model = "claude-haiku-4-5") => ({
  db: makeDb(model),
  workspaceId: "ws",
  userId: "u",
});
const activate = (model?: string) =>
  voiceService.activate(ctx(model), { workflowId: "wf", phoneNumberId: "p" });
const sync = (model = "claude-haiku-4-5") =>
  voiceService.syncDeployedVersion(
    ctx(),
    { id: "wf", name: "Front desk" },
    version(model) as never,
  );

const liveAgent = { id: "agent", enabled: true, externalAssistantId: "old" };
const plan = (id: string, maxVoiceAgents: number | null = null) => ({
  plan: {
    id,
    features: { voiceAgents: id !== "none" },
    limits: { maxVoiceAgents, maxPhoneNumbers: 1 },
  },
});

beforeEach(() => {
  vi.resetAllMocks();
  billing.getActiveSubscription.mockResolvedValue(plan("free"));
  billing.countVoiceAgents.mockResolvedValue(0);
  repo.getVoiceAgentByWorkflow.mockResolvedValue(null);
  repo.getPhoneNumber.mockResolvedValue({
    id: "p",
    voiceAgentId: null,
    vapiPhoneNumberId: "vp",
    monthlyCostCents: 100,
  });
  repo.insertVoiceAgent.mockImplementation(async (_db, values) => ({
    id: "agent",
    ...values,
  }));
  repo.updateVoiceAgent.mockImplementation(async (_db, _id, values) => ({
    ...liveAgent,
    ...values,
  }));
  repo.listNumbersForAgent.mockResolvedValue([]);
  vapi.createAssistant.mockResolvedValue({ id: "new" });
  vapi.updateAssistant.mockResolvedValue(true);
  vapi.deleteAssistant.mockResolvedValue(undefined);
});

describe("voiceService.activate", () => {
  it("creates one assistant the first time and pins the version", async () => {
    await expect(activate()).resolves.toEqual({ voiceAgentId: "agent" });
    expect(vapi.createAssistant).toHaveBeenCalledOnce();
    expect(repo.insertVoiceAgent.mock.calls[0]?.[1]).toMatchObject({
      externalAssistantId: "new",
      workflowVersionId: "v2",
    });
    expect(vapi.bindAssistantToNumber).toHaveBeenCalledWith("vp", "new");
    expect(mocks.markWorkflowDeployed.mock.calls[0]?.slice(1)).toEqual([
      "wf",
      "ws",
      "v2",
    ]);
    expect(usage).toHaveBeenCalledOnce();
  });

  it("updates the existing assistant instead of creating another", async () => {
    repo.getVoiceAgentByWorkflow.mockResolvedValue(liveAgent);
    await activate();
    expect(vapi.updateAssistant.mock.calls[0]?.[0]).toBe("old");
    expect(vapi.createAssistant).not.toHaveBeenCalled();
    expect(repo.insertVoiceAgent).not.toHaveBeenCalled();
    expect(vapi.bindAssistantToNumber).toHaveBeenCalledWith("vp", "old");
  });

  it("can be repeated on the same number without charging again", async () => {
    repo.getVoiceAgentByWorkflow.mockResolvedValue(liveAgent);
    repo.getPhoneNumber.mockResolvedValue({
      id: "p",
      voiceAgentId: "agent",
      vapiPhoneNumberId: "vp",
    });
    await expect(activate()).resolves.toEqual({ voiceAgentId: "agent" });
    expect(usage).not.toHaveBeenCalled();
  });

  it("refuses a number that belongs to another agent", async () => {
    repo.getPhoneNumber.mockResolvedValue({ id: "p", voiceAgentId: "other" });
    await expect(activate()).rejects.toThrow(/already assigned/);
    expect(vapi.createAssistant).not.toHaveBeenCalled();
  });

  it("reuses the row of a deactivated agent with a new assistant", async () => {
    repo.getVoiceAgentByWorkflow.mockResolvedValue({
      ...liveAgent,
      enabled: false,
    });
    await activate();
    expect(vapi.updateAssistant).not.toHaveBeenCalled();
    expect(repo.insertVoiceAgent).not.toHaveBeenCalled();
    expect(repo.updateVoiceAgent.mock.calls[0]?.[2]).toMatchObject({
      enabled: true,
      externalAssistantId: "new",
    });
  });

  it("removes a new assistant when a later step fails", async () => {
    vapi.bindAssistantToNumber.mockRejectedValue(new Error("bind failed"));
    vapi.deleteAssistant.mockRejectedValue(new Error("delete failed"));
    await expect(activate()).rejects.toThrow("bind failed");
    expect(vapi.deleteAssistant).toHaveBeenCalledWith("new");
  });

  it("never removes an existing assistant when a later step fails", async () => {
    repo.getVoiceAgentByWorkflow.mockResolvedValue(liveAgent);
    vapi.bindAssistantToNumber.mockRejectedValue(new Error("bind failed"));
    await expect(activate()).rejects.toThrow("bind failed");
    expect(vapi.deleteAssistant).not.toHaveBeenCalled();
  });
});

describe("checks before Vapi is called", () => {
  const expectNoVapiCall = () => {
    expect(vapi.createAssistant).not.toHaveBeenCalled();
    expect(vapi.updateAssistant).not.toHaveBeenCalled();
  };

  it("refuses a model Vapi can't run", async () => {
    billing.getActiveSubscription.mockResolvedValue(plan("pro"));
    await expect(activate("claude-opus-4-8")).rejects.toThrow(
      /can't be used for voice agents/,
    );
    expectNoVapiCall();
  });

  it("refuses a pro model on the free plan", async () => {
    await expect(activate("claude-opus-4-6")).rejects.toThrow(
      /not available on the free plan/,
    );
    expectNoVapiCall();
  });

  it("refuses a plan without voice agents", async () => {
    billing.getActiveSubscription.mockResolvedValue(plan("none"));
    await expect(activate()).rejects.toThrow(/not available on your current/);
    expectNoVapiCall();
  });

  it("refuses a new agent at the plan limit, but not an update", async () => {
    billing.getActiveSubscription.mockResolvedValue(plan("free", 1));
    billing.countVoiceAgents.mockResolvedValue(1);
    await expect(activate()).rejects.toThrow(/Voice agent limit reached/);
    expectNoVapiCall();

    repo.getVoiceAgentByWorkflow.mockResolvedValue(liveAgent);
    await expect(activate()).resolves.toEqual({ voiceAgentId: "agent" });
  });

  it("refuses to buy a number past the plan limit", async () => {
    billing.countPhoneNumbers.mockResolvedValue(1);
    await expect(
      voiceService.buyNumber(ctx(), {
        phoneNumber: "+14155550100",
        source: "managed",
      }),
    ).rejects.toThrow(/Phone number limit reached/);
    expect(mocks.loadTwilioCreds).not.toHaveBeenCalled();
  });
});

describe("voiceService.syncDeployedVersion", () => {
  it("does nothing for a workflow that isn't live", async () => {
    await sync();
    repo.getVoiceAgentByWorkflow.mockResolvedValue({
      ...liveAgent,
      enabled: false,
    });
    await sync();
    expect(vapi.updateAssistant).not.toHaveBeenCalled();
    expect(vapi.createAssistant).not.toHaveBeenCalled();
  });

  it("updates the live assistant to the deployed version", async () => {
    repo.getVoiceAgentByWorkflow.mockResolvedValue(liveAgent);
    await sync();
    expect(vapi.updateAssistant.mock.calls[0]?.[0]).toBe("old");
    expect(repo.updateVoiceAgent.mock.calls[0]?.[2]).toMatchObject({
      workflowVersionId: "v2",
    });
  });

  it("recreates an assistant deleted at Vapi and moves its numbers", async () => {
    repo.getVoiceAgentByWorkflow.mockResolvedValue(liveAgent);
    repo.listNumbersForAgent.mockResolvedValue([{ vapiPhoneNumberId: "vp" }]);
    vapi.updateAssistant.mockResolvedValue(false);
    await sync();
    expect(repo.updateVoiceAgent.mock.calls[0]?.[2]).toMatchObject({
      externalAssistantId: "new",
    });
    expect(vapi.bindAssistantToNumber).toHaveBeenCalledWith("vp", "new");
  });
});
