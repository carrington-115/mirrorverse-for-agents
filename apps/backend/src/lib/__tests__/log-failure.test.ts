import { afterEach, describe, expect, it, vi } from "vitest";

import { logFailure } from "../log-failure";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("logFailure", () => {
  it("logs in production without the query parameters", () => {
    vi.stubEnv("NODE_ENV", "production");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    logFailure(
      "chat: usage write failed",
      new Error("Failed query: insert into x values ($1)\nparams: secret", {
        cause: new Error("connection closed\ndetail: secret"),
      }),
      { chatId: "c1" },
    );

    const line = error.mock.calls[0]?.[0] as string;
    expect(JSON.parse(line)).toMatchObject({
      level: "error",
      msg: "chat: usage write failed",
      chatId: "c1",
      error: "Failed query: insert into x values ($1)",
      cause: "connection closed",
    });
    expect(line).not.toContain("secret");
  });

  it("accepts a thrown value that is not an Error", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    logFailure("x", "plain");
    expect(JSON.parse(error.mock.calls[0]?.[0] as string)).toMatchObject({
      error: "plain",
    });
  });
});
