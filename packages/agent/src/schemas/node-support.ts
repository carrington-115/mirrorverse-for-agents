// Parts of a workflow the runtime accepts but does nothing with. Old workflows
// may still contain them, so documents stay valid; the palette and the workflow
// builder don't offer them, and a run that meets one logs a warning.
// Remove an entry here once the runtime supports it.

const INACTIVE_NODE_KINDS: Readonly<Record<string, string>> = {
  "ai.memory": "Agent memory isn't supported yet, so this step has no effect.",
  "ai.output_parser": "Output parsers aren't supported yet, so this step has no effect.",
  "core.respond_to_webhook":
    "Custom webhook responses aren't supported yet, so this step only passes its input on.",
};

const INACTIVE_AGENT_SLOTS: Readonly<Record<string, string>> = {
  ai_memory: "Agent memory isn't supported yet, so the connected memory is ignored.",
  ai_tool: "Agent tools aren't supported yet, so the connected tools are ignored.",
  ai_outputParser: "Output parsers aren't supported yet, so the connected parser is ignored.",
};

function lookup(table: Readonly<Record<string, string>>, key: string): string | null {
  return Object.hasOwn(table, key) ? (table[key] ?? null) : null;
}

/** Why a node does nothing (or can't run), or null if the runtime supports it. */
export function inactiveNodeReason(node: {
  readonly type: string;
  readonly params: Readonly<Record<string, unknown>>;
}): string | null {
  if (node.type === "core.tool_call") {
    const server = node.params.mcpServerId;
    return typeof server === "string" &&
      server !== "" &&
      server !== "composio" &&
      !server.startsWith("first_party.")
      ? "Custom MCP servers can't be used in workflows yet, so this step fails when it runs."
      : null;
  }
  return lookup(INACTIVE_NODE_KINDS, node.type);
}

/** Why a connection into this agent port is ignored, or null if it is used. */
export function inactiveSlotReason(port: string): string | null {
  // Connections drawn on the canvas carry an -in/-out handle suffix.
  return lookup(INACTIVE_AGENT_SLOTS, port.replace(/-(in|out)$/, ""));
}
