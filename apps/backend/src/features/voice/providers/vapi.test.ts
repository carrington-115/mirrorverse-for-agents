import { beforeEach, describe, expect, it, vi } from "vitest";

const assistants = vi.hoisted(() => ({ update: vi.fn(), delete: vi.fn() }));

vi.mock("@mirrorverse/env/backend", () => ({ env: {} }));
vi.mock("@vapi-ai/server-sdk", () => {
  class VapiError extends Error {
    constructor(readonly statusCode: number) {
      super(`status ${statusCode}`);
    }
  }
  class VapiClient {
    assistants = assistants;
  }
  return { VapiClient, VapiError };
});

import { VapiError } from "@vapi-ai/server-sdk";

import { deleteAssistant, updateAssistant } from "./vapi";

// The mocked class takes a plain status code.
const MockError = VapiError as unknown as new (status: number) => Error;

beforeEach(() => {
  vi.resetAllMocks();
});

describe("assistants that no longer exist at Vapi", () => {
  it("reports them on update and ignores them on delete", async () => {
    assistants.update.mockRejectedValue(new MockError(404));
    assistants.delete.mockRejectedValue(new MockError(404));
    await expect(updateAssistant("a", {})).resolves.toBe(false);
    await expect(deleteAssistant("a")).resolves.toBeUndefined();
  });

  it("passes other errors on", async () => {
    assistants.update.mockRejectedValue(new MockError(500));
    assistants.delete.mockRejectedValue(new MockError(500));
    await expect(updateAssistant("a", {})).rejects.toThrow("status 500");
    await expect(deleteAssistant("a")).rejects.toThrow("status 500");
  });
});
