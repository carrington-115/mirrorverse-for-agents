/**
 * Calls every model in the chat picker with REAL API requests, which cost money.
 *
 *   pnpm smoke:models                                 all picker models
 *   pnpm smoke:models -- --model=<id> --model=<id>    only these
 *   pnpm smoke:models -- --skip-builder               skip the costliest check
 *
 * Reads the API keys from apps/backend/.env. Never touches the database.
 */
import { generateText, tool, type UIMessage } from "ai";
import type { Database } from "@mirrorverse/db";
import { z } from "zod";

import { ACTIVE_MODELS, getModel } from "../src/models/registry";
import { buildRequestOptions } from "../src/models/request-options";
import { resolveModel } from "../src/models/resolve";
import { runMirrorpilot } from "../src/runtime";
import { buildWorkflowDocument } from "../src/tools/workflow-commit/builder";

import { readStream } from "./read-stream";

const TOOL_RESULT = "shipped-7431";

async function checkChat(modelId: string): Promise<void> {
  const messages: UIMessage[] = [
    {
      id: "smoke",
      role: "user",
      parts: [
        {
          type: "text",
          text: "Call lookup_order for order 42, then reply with the exact status it returns.",
        },
      ],
    },
  ];
  const response = await runMirrorpilot({
    // Only workflow_commit reads the database, and the prompt never needs it.
    db: {} as Database,
    userId: "smoke",
    workspaceId: "smoke",
    chatId: "smoke",
    model: modelId,
    messages,
    maxSteps: 3,
    additionalTools: {
      lookup_order: tool({
        description: "Look up the status of an order.",
        inputSchema: z.object({ orderId: z.string() }),
        execute: async () => ({ status: TOOL_RESULT }),
      }),
    },
  });
  const { calledTools, text, error } = readStream(await response.text());
  if (error) throw new Error(error);
  if (!calledTools.includes("lookup_order")) throw new Error("did not call the tool");
  if (!text.includes(TOOL_RESULT)) throw new Error("did not use the tool result");
}

async function checkAgentNode(modelId: string): Promise<void> {
  const { text } = await generateText({
    model: resolveModel(modelId),
    prompt: "Reply with the single word: ready",
    ...buildRequestOptions(modelId, { maxOutputTokens: 1024, temperature: 0.7 }),
  });
  if (!text.trim()) throw new Error("empty answer");
}

async function checkBuilder(modelId: string): Promise<void> {
  await buildWorkflowDocument(
    modelId,
    "An automation with a manual trigger followed by one HTTP GET request to https://example.com.",
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const requested = args.flatMap((a) => (a.startsWith("--model=") ? [a.slice(8)] : []));
  const modelIds = requested.length > 0 ? requested : ACTIVE_MODELS.map((m) => m.id);
  modelIds.forEach(getModel);

  const checks: [string, (modelId: string) => Promise<void>][] = [
    ["chat", checkChat],
    ["agent node", checkAgentNode],
  ];
  if (!args.includes("--skip-builder")) checks.push(["builder", checkBuilder]);

  // The SDK reports settings it dropped or didn't recognise through this hook.
  let warnings: string[] = [];
  Object.assign(globalThis, {
    AI_SDK_LOG_WARNINGS: (options: { warnings: unknown[] }) => {
      warnings.push(...options.warnings.map((w) => JSON.stringify(w)));
    },
  });

  const rows: string[] = [];
  let failed = false;
  for (const modelId of modelIds) {
    for (const [name, check] of checks) {
      warnings = [];
      let result = "pass";
      try {
        await check(modelId);
      } catch (err) {
        failed = true;
        result = `FAIL: ${err instanceof Error ? err.message : String(err)}`;
      }
      const cells = [modelId, name, result, [...new Set(warnings)].join("; ") || "-"];
      rows.push(`| ${cells.map((c) => c.replace(/\s+/g, " ").replace(/\|/g, "/")).join(" | ")} |`);
    }
  }

  console.log(`\n| Model | Check | Result | Warnings |\n|---|---|---|---|\n${rows.join("\n")}`);
  process.exit(failed ? 1 : 0);
}

void main();
