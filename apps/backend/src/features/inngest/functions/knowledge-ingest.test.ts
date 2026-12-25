import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  safeFetch,
  assertPublicUrl,
  generateText,
  updateDocumentStatus,
  createFunction,
} = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  assertPublicUrl: vi.fn(),
  generateText: vi.fn(),
  updateDocumentStatus: vi.fn(),
  createFunction: vi.fn((_config: unknown, handler: unknown) => handler),
}));

vi.mock("@mirrorverse/db", () => ({ schema: {} }));
vi.mock("@mirrorverse/agent", () => ({
  MODEL_DEFAULTS: { vision: "vision-model" },
}));
vi.mock("ai", () => ({ generateText }));
vi.mock("../../../lib/safe-fetch", () => ({ safeFetch, assertPublicUrl }));
vi.mock("../../../lib/storage", () => ({
  storageOrigin: () => "https://project.supabase.test",
}));
vi.mock("../../knowledge/embed", () => ({}));
vi.mock("../../knowledge/repo", () => ({
  updateDocumentStatus,
  // Reuse an existing document so the run ends right after fetch-and-parse.
  findReadyDocByHash: vi.fn(async () => ({ chunkCount: 1 })),
}));
vi.mock("../client", () => ({ inngest: { createFunction } }));
vi.mock("../events", () => ({ knowledgeIngestEvent: {} }));
vi.mock("../../notifications/email", () => ({ sendFirstKbEmail: vi.fn() }));

import type { Database } from "@mirrorverse/db";

import { ingestDocumentInput } from "../../knowledge/inputs";
import { makeKnowledgeIngestFunction } from "./knowledge-ingest";

const SIGNED_URL =
  "https://project.supabase.test/storage/v1/object/sign/knowledge-base/a?token=t";

function ingest(
  sourceType: string,
  contentOrUrl: string,
  extra: Record<string, string> = {},
) {
  const handler = makeKnowledgeIngestFunction({} as Database) as unknown as (
    ctx: unknown,
  ) => Promise<unknown>;
  return handler({
    event: {
      data: {
        documentId: "d",
        kbId: "k",
        workspaceId: "w",
        sourceType,
        contentOrUrl,
        ...extra,
      },
    },
    step: { run: (_id: string, fn: () => unknown) => fn() },
  });
}

function response(body: string, contentType = "text/plain") {
  return { ok: true, status: 200, contentType, body: Buffer.from(body) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("ingest must not call fetch directly");
    }),
  );
  assertPublicUrl.mockResolvedValue(undefined);
  safeFetch.mockResolvedValue(response("stored text"));
  generateText.mockResolvedValue({ text: "a cat" });
});

describe("URL sources", () => {
  it("fails the document without fetching or calling Jina when the URL is blocked", async () => {
    assertPublicUrl.mockRejectedValue(
      new Error("This address is not allowed: 10.0.0.1"),
    );

    await expect(ingest("url", "http://10.0.0.1/")).rejects.toThrow(
      "not allowed",
    );

    expect(safeFetch).not.toHaveBeenCalled();
    expect(updateDocumentStatus).toHaveBeenLastCalledWith({}, "d", "failed", {
      errorMessage: "This address is not allowed: 10.0.0.1",
    });
  });

  it("never treats a user URL as trusted, even on the storage host", async () => {
    await ingest("url", SIGNED_URL);
    expect(safeFetch).toHaveBeenCalledTimes(2);
    for (const [, options] of safeFetch.mock.calls) {
      expect(options).not.toHaveProperty("trustedOrigin");
    }
  });

  it.each(["ftp://example.com/a", "file:///etc/passwd", "javascript:alert(1)"])(
    "rejects %s at input validation",
    (url) => {
      const input = { kbId: "k", sourceType: "url", url };
      expect(ingestDocumentInput.safeParse(input).success).toBe(false);
      expect(
        ingestDocumentInput.safeParse({ ...input, url: "https://a.com" })
          .success,
      ).toBe(true);
    },
  );
});

describe("stored files", () => {
  it("trusts only the storage origin for text files", async () => {
    await ingest("file", SIGNED_URL, {
      mediaType: "text/plain",
      fileName: "a.txt",
    });
    expect(safeFetch).toHaveBeenCalledWith(
      SIGNED_URL,
      expect.objectContaining({
        trustedOrigin: "https://project.supabase.test",
      }),
    );
  });

  it("downloads images itself instead of passing the URL to the AI SDK", async () => {
    await ingest("image", SIGNED_URL);
    const [{ messages }] = generateText.mock.calls[0];
    expect(messages[0].content[1]).toEqual({
      type: "image",
      image: Buffer.from("stored text"),
    });
  });

  it("marks the document failed when the download fails", async () => {
    safeFetch.mockResolvedValue({ ...response(""), ok: false, status: 403 });
    await expect(ingest("pdf", SIGNED_URL)).rejects.toThrow(
      "HTTP 403 fetching file",
    );
    expect(updateDocumentStatus).toHaveBeenLastCalledWith(
      {},
      "d",
      "failed",
      expect.objectContaining({ errorMessage: "HTTP 403 fetching file" }),
    );
  });
});
