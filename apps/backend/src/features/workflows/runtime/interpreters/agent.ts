import { generateText } from "ai";
import { schema, type Database } from "@mirrorverse/db";
import type {
  JsonValue,
  WorkflowNode,
  WorkflowDocument,
} from "@mirrorverse/types";

import {
  MODEL_DEFAULTS,
  breakdownStepUsage,
  buildRequestOptions,
  resolveModel,
} from "@mirrorverse/agent";
import { inactiveSlotReason } from "@mirrorverse/agent/schemas";

import { addCreditsUsed, sumCredits } from "../../../billing/credit-counter";
import { assertModelAllowed } from "../../../billing/model-access";
import { filterKbIdsByWorkspace } from "../../../knowledge/repo";
import { searchAcrossKnowledgeBases } from "../../../knowledge/search";

import { matchesSlotPort } from "../connection-ports";
import type { CostTracker } from "../cost-tracker";
import type { RunState } from "../run-state";
import { warningLog, type InterpretResult } from "./types";

const { usageEvents } = schema;

interface LanguageModelParams {
  readonly model: string;
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
  readonly maxTokens?: number; // legacy alias — emitted by older builder versions
}

interface RetrieverParams {
  readonly knowledgeBaseId?: string;
  readonly topK?: number;
  readonly minScore?: number | null;
}

interface AgentParams {
  readonly systemPrompt?: string;
  readonly userPromptTemplate?: string;
  readonly outputMode?: string;
}

export function findSlotNode(
  doc: WorkflowDocument,
  agentNodeId: string,
  slotName: string,
): WorkflowNode | null {
  const conn = doc.connections.find(
    (c) => c.to === agentNodeId && matchesSlotPort(c.toPort, slotName),
  );
  if (!conn) return null;
  return doc.nodes.find((n) => n.id === conn.from) ?? null;
}

/** One message per kind of connection into the agent that the runtime ignores. */
export function findIgnoredSlots(
  doc: WorkflowDocument,
  agentNodeId: string,
): string[] {
  const reasons = doc.connections
    .filter((c) => c.to === agentNodeId)
    .map((c) => inactiveSlotReason(c.toPort))
    .filter((reason) => reason !== null);
  return [...new Set(reasons)];
}

export async function interpretAgent(
  node: WorkflowNode,
  input: JsonValue,
  state: RunState,
  doc: WorkflowDocument,
  workspaceId: string,
  runId: string,
  db: Database,
  costTracker: CostTracker,
): Promise<InterpretResult> {
  const params = state.resolveParams(node.params, input) as AgentParams;

  // Resolve the wired language model node, or fall back to a default.
  const lmNode = findSlotNode(doc, node.id, "ai_languageModel");
  const rawLmParams = lmNode ? (lmNode.params as Record<string, unknown>) : {};
  const lmParams: LanguageModelParams = {
    model:
      (rawLmParams.model as string | undefined) ?? MODEL_DEFAULTS.agentNode,
    temperature: (rawLmParams.temperature as number | undefined) ?? 0.7,
    // Accept both field names; maxOutputTokens wins if both are present.
    maxOutputTokens:
      (rawLmParams.maxOutputTokens as number | undefined) ??
      (rawLmParams.maxTokens as number | undefined) ??
      1024,
  };

  // Backstop for workflows saved before a downgrade: every workflow and Slack
  // run reaches this point.
  await assertModelAllowed(db, workspaceId, {
    nodeId: lmNode?.id ?? node.id,
    modelId: lmParams.model,
  });
  // Throws on an unregistered id, before any tokens are spent.
  const model = resolveModel(lmParams.model);
  const systemPrompt = params.systemPrompt ?? "You are a helpful assistant.";
  const userTemplate = params.userPromptTemplate ?? "{{ $json }}";

  // Resolve the user prompt template against the node's input.
  const resolved = state.resolveParams({ prompt: userTemplate }, input);
  const userPrompt =
    typeof resolved.prompt === "string"
      ? resolved.prompt
      : JSON.stringify(resolved.prompt ?? input);

  // --- Retriever (RAG) slot ---
  const retrieverNode = findSlotNode(doc, node.id, "ai_retriever");
  let ragContext = "";

  if (retrieverNode) {
    const rp = retrieverNode.params as RetrieverParams;
    const kbId = rp.knowledgeBaseId ?? "";
    if (kbId) {
      // Re-validate against the workspace to prevent cross-tenant reads.
      const ownedIds = await filterKbIdsByWorkspace(db, [kbId], workspaceId);
      if (ownedIds.length > 0) {
        const chunks = await searchAcrossKnowledgeBases(
          db,
          ownedIds,
          userPrompt,
          rp.topK ?? 6,
          rp.minScore ?? undefined,
        );
        if (chunks.length > 0) {
          ragContext =
            "\n\n---\nRelevant context:\n" +
            chunks.map((c) => c.content).join("\n\n---\n");
        }
      }
    }
  }

  const effectiveSystemPrompt = ragContext
    ? `${systemPrompt}${ragContext}`
    : systemPrompt;

  const { text, usage } = await generateText({
    model,
    system: effectiveSystemPrompt,
    prompt: userPrompt,
    ...buildRequestOptions(lmParams.model, {
      maxOutputTokens: lmParams.maxOutputTokens ?? 1024,
      temperature: lmParams.temperature ?? 0.7,
    }),
    experimental_telemetry: {
      isEnabled: true,
      functionId: "workflow-agent",
      // Prompts here can contain workspace secrets and customer records.
      recordInputs: false,
      recordOutputs: false,
      metadata: { workspaceId, runId, nodeId: node.id },
    },
  });

  // Record token usage for billing.
  const breakdown = breakdownStepUsage(usage, lmParams.model);
  const cachedTokens = breakdown.entries
    .filter(
      (entry) =>
        entry.kind === "llm_input_cache_read" ||
        entry.kind === "llm_input_cache_write",
    )
    .reduce((sum, entry) => sum + entry.quantity, 0);

  const stepCost = {
    tokensIn: usage?.inputTokens ?? 0,
    tokensInCached: cachedTokens,
    tokensOut: usage?.outputTokens ?? 0,
    costCents: breakdown.totalCostCents,
  };
  costTracker.add(stepCost);

  if (breakdown.entries.length > 0) {
    const inserted = await db
      .insert(usageEvents)
      .values(
        breakdown.entries.map((entry) => ({
          workspaceId,
          runId,
          kind: entry.kind,
          quantity: entry.quantity,
          unit: entry.unit,
          model: entry.model,
          costCents: entry.costCents,
          credits: entry.credits,
          idempotencyKey: `run:${runId}:node:${node.id}:${entry.kind}`,
        })),
      )
      .onConflictDoNothing()
      .returning({ credits: usageEvents.credits });
    await addCreditsUsed(db, workspaceId, sumCredits(inserted));
  }

  return {
    // Raw string by design — $('id').item.json resolves directly to this value in templates.
    output: text as JsonValue,
    nextPorts: ["main"],
    cost: stepCost,
    logs: findIgnoredSlots(doc, node.id).map(warningLog),
  };
}
