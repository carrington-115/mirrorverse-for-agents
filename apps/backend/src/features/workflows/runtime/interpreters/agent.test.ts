import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowDocument, WorkflowNode } from "@mirrorverse/types";

// agent.ts imports @mirrorverse/db (env-validating at module load) and the
// knowledge repo/search modules — none of which findSlotNode touches. Stub
// them out so importing this module doesn't require real env vars.
vi.mock("@mirrorverse/db", () => ({ schema: {} }));
vi.mock("../../../billing/credit-counter", () => ({
  addCreditsUsed: vi.fn(),
  sumCredits: vi.fn(() => 0),
}));
vi.mock("../../../knowledge/repo", () => ({ filterKbIdsByWorkspace: vi.fn() }));
vi.mock("../../../knowledge/search", () => ({
  searchAcrossKnowledgeBases: vi.fn(),
}));

const { generateText, getActiveSubscription } = vi.hoisted(() => ({
  generateText: vi.fn(),
  getActiveSubscription: vi.fn(),
}));
vi.mock("../../../billing/repo", () => ({ getActiveSubscription }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText,
}));

import type { Database } from "@mirrorverse/db";
import { MODEL_DEFAULTS } from "@mirrorverse/agent";

import { CostTracker } from "../cost-tracker";
import { RunState } from "../run-state";
import { findSlotNode, interpretAgent } from "./agent";

function node(id: string, type: string): WorkflowNode {
  return { id, type, position: { x: 0, y: 0 }, params: {} };
}

function doc(
  nodes: WorkflowNode[],
  connections: WorkflowDocument["connections"],
): WorkflowDocument {
  return { name: "test", nodes, connections };
}

describe("findSlotNode", () => {
  const agent = node("agent_1", "ai.agent");
  const lm = node("lm_1", "ai.language_model");
  const retriever = node("retriever_1", "ai.retriever");

  it("matches a bare toPort (AI-generated connection)", () => {
    const document = doc(
      [agent, lm],
      [
        {
          from: "lm_1",
          fromPort: "ai_languageModel",
          to: "agent_1",
          toPort: "ai_languageModel",
        },
      ],
    );
    expect(findSlotNode(document, "agent_1", "ai_languageModel")).toEqual(lm);
  });

  it("matches a -in suffixed toPort (user-drawn canvas connection)", () => {
    const document = doc(
      [agent, lm],
      [
        {
          from: "lm_1",
          fromPort: "ai_languageModel-out",
          to: "agent_1",
          toPort: "ai_languageModel-in",
        },
      ],
    );
    expect(findSlotNode(document, "agent_1", "ai_languageModel")).toEqual(lm);
  });

  it("does not match a connection for a different slot", () => {
    const document = doc(
      [agent, retriever],
      [
        {
          from: "retriever_1",
          fromPort: "ai_retriever-out",
          to: "agent_1",
          toPort: "ai_retriever-in",
        },
      ],
    );
    expect(findSlotNode(document, "agent_1", "ai_languageModel")).toBeNull();
  });

  it("returns null when there is no matching connection", () => {
    const document = doc([agent], []);
    expect(findSlotNode(document, "agent_1", "ai_languageModel")).toBeNull();
  });

  it("returns the correct source node when multiple connections exist", () => {
    const document = doc(
      [agent, lm, retriever],
      [
        {
          from: "retriever_1",
          fromPort: "ai_retriever-out",
          to: "agent_1",
          toPort: "ai_retriever-in",
        },
        {
          from: "lm_1",
          fromPort: "ai_languageModel-out",
          to: "agent_1",
          toPort: "ai_languageModel-in",
        },
      ],
    );
    expect(findSlotNode(document, "agent_1", "ai_languageModel")).toEqual(lm);
    expect(findSlotNode(document, "agent_1", "ai_retriever")).toEqual(
      retriever,
    );
  });
});

describe("interpretAgent model resolution", () => {
  beforeEach(() =>
    getActiveSubscription.mockResolvedValue({ plan: { id: "pro" } }),
  );

  it("refuses a pro model on the free plan without calling it", async () => {
    generateText.mockClear();
    getActiveSubscription.mockResolvedValue({ plan: { id: "free" } });
    await expect(run({ model: "claude-opus-4-7" })).rejects.toThrow(
      /not available on the free plan/,
    );
    expect(generateText).not.toHaveBeenCalled();
  });

  const agent = node("agent_1", "ai.agent");

  function run(lmParams?: WorkflowNode["params"]) {
    const lm: WorkflowNode = {
      ...node("lm_1", "ai.language_model"),
      params: lmParams ?? {},
    };
    const document = lmParams
      ? doc(
          [agent, lm],
          [
            {
              from: "lm_1",
              fromPort: "ai_languageModel",
              to: "agent_1",
              toPort: "ai_languageModel",
            },
          ],
        )
      : doc([agent], []);
    return interpretAgent(
      agent,
      "hi",
      new RunState(),
      document,
      "ws_1",
      "run_1",
      {} as Database,
      new CostTracker(),
    );
  }

  beforeEach(() => {
    generateText
      .mockReset()
      .mockResolvedValue({ text: "ok", usage: undefined });
  });

  it("uses the default agent model when none is wired in", async () => {
    await run();
    expect(generateText.mock.calls[0][0].model).toMatchObject({
      modelId: MODEL_DEFAULTS.agentNode,
    });
  });

  it("takes the provider from the model id, not the node's provider field", async () => {
    await run({ provider: "anthropic", model: "gpt-5-nano" });
    expect(generateText.mock.calls[0][0].model.provider).toContain("openai");
  });

  it("rejects an unregistered model before calling it", async () => {
    await expect(run({ model: "gemini-2.0-flash" })).rejects.toThrow(
      "Unknown model id: gemini-2.0-flash",
    );
    expect(generateText).not.toHaveBeenCalled();
  });

  it("traces the call without its prompt or answer", async () => {
    await run();
    expect(generateText.mock.calls[0][0].experimental_telemetry).toMatchObject({
      isEnabled: true,
      recordInputs: false,
      recordOutputs: false,
      metadata: { workspaceId: "ws_1", runId: "run_1", nodeId: "agent_1" },
    });
  });
});
