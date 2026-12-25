export interface StreamSummary {
  readonly calledTools: readonly string[];
  readonly text: string;
  readonly error: string | null;
}

/** Summarises the UI message stream returned by `runMirrorpilot`. */
export function readStream(sse: string): StreamSummary {
  const calledTools: string[] = [];
  let text = "";
  let error: string | null = null;

  for (const line of sse.split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    const chunk = JSON.parse(line.slice("data: ".length)) as {
      type: string;
      toolName?: string;
      delta?: string;
      errorText?: string;
    };
    if (chunk.type === "tool-input-available" && chunk.toolName) calledTools.push(chunk.toolName);
    if (chunk.type === "text-delta") text += chunk.delta ?? "";
    if (chunk.errorText) error ??= chunk.errorText;
  }
  return { calledTools, text, error };
}
