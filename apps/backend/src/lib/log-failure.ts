const MAX_MESSAGE_LENGTH = 300;

// Database errors list the query parameters after the first line. Those can be
// customer data, so only the first line is logged.
function firstLine(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return (message.split("\n")[0] ?? "").slice(0, MAX_MESSAGE_LENGTH);
}

/**
 * Logs an error the caller recovers from, in every environment. Pass ids in
 * `fields`, never user content.
 */
export function logFailure(
  context: string,
  err: unknown,
  fields: Readonly<Record<string, string | null | undefined>> = {},
): void {
  const cause = err instanceof Error ? err.cause : undefined;
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      msg: context,
      ...fields,
      error: firstLine(err),
      ...(cause !== undefined && { cause: firstLine(cause) }),
    }),
  );
}
