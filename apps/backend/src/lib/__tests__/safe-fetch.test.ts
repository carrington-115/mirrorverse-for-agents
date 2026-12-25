import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { lookup, fetchSpy } = vi.hoisted(() => ({
  lookup: vi.fn(),
  fetchSpy: vi.fn(),
}));

vi.mock("node:dns", () => ({ default: { lookup }, lookup }));
// Real undici unless a test queues a response, so connect-time checks run.
vi.mock("undici", async (importOriginal) => {
  const actual = await importOriginal<typeof import("undici")>();
  fetchSpy.mockImplementation(actual.fetch);
  return { ...actual, fetch: fetchSpy };
});

import {
  BlockedUrlError,
  ResponseTooLargeError,
  assertPublicUrl,
  isPublicAddress,
  safeFetch,
} from "../safe-fetch";

type LookupCallback = (
  err: Error | null,
  addresses: { address: string; family: number }[],
) => void;

const OPTIONS = { timeoutMs: 5_000, maxBytes: 1_000 };
const PUBLIC_IP = "93.184.215.14";

function resolveTo(...addresses: string[]) {
  return (_host: string, _options: unknown, callback: LookupCallback) =>
    callback(
      null,
      addresses.map((address) => ({
        address,
        family: address.includes(":") ? 6 : 4,
      })),
    );
}

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { location } });
}

let server: Server;
let origin: string;
let port: number;
let hits: string[];

beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url ?? "");
    if (req.url === "/big") return res.end("x".repeat(5_000));
    if (req.url === "/bomb") {
      res.setHeader("content-encoding", "gzip");
      return res.end(gzipSync("x".repeat(500_000)));
    }
    if (req.url === "/to-metadata") {
      res.writeHead(302, {
        location: "http://169.254.169.254/latest/meta-data",
      });
      return res.end();
    }
    if (req.url === "/slow") return undefined;
    if (req.url === "/missing") res.statusCode = 404;
    res.setHeader("content-type", "text/plain");
    return res.end("hello");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  hits = [];
  lookup.mockReset().mockImplementation(resolveTo(PUBLIC_IP));
  fetchSpy.mockClear();
});

describe("isPublicAddress", () => {
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.31.255.255",
    "192.168.1.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::7f00:1",
    "fc00::1",
    "fd00:ec2::254",
    "fe80::1",
    "ff02::1",
    "2002:7f00:1::",
    "not-an-ip",
  ])("rejects %s", (address) => expect(isPublicAddress(address)).toBe(false));

  it.each([PUBLIC_IP, "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111"])(
    "allows %s",
    (address) => expect(isPublicAddress(address)).toBe(true),
  );
});

describe("safeFetch", () => {
  it.each([
    "http://localhost.test/",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "ftp://example.com/",
    "file:///etc/passwd",
    "nonsense",
  ])("blocks %s", async (url) => {
    lookup.mockImplementation(resolveTo("127.0.0.1"));
    await expect(safeFetch(url, OPTIONS)).rejects.toBeInstanceOf(
      BlockedUrlError,
    );
  });

  it("blocks a name when any of its addresses is private", async () => {
    lookup.mockImplementation(resolveTo(PUBLIC_IP, "10.0.0.1"));
    await expect(
      safeFetch("http://mixed.test/", OPTIONS),
    ).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("blocks a name that rebinds to a private address after being checked", async () => {
    const url = `http://rebind.test:${port}/`;
    lookup.mockImplementationOnce(resolveTo(PUBLIC_IP));
    await expect(assertPublicUrl(url)).resolves.toBeUndefined();

    lookup.mockImplementation(resolveTo("127.0.0.1"));
    await expect(safeFetch(url, OPTIONS)).rejects.toBeInstanceOf(
      BlockedUrlError,
    );
    expect(hits).toEqual([]);
  });

  it("blocks a redirect to a private address", async () => {
    fetchSpy.mockResolvedValueOnce(
      redirect("http://169.254.169.254/latest/meta-data"),
    );
    await expect(
      safeFetch("https://example.com/", OPTIONS),
    ).rejects.toBeInstanceOf(BlockedUrlError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("blocks a redirect to a name that resolves to a private address", async () => {
    lookup.mockImplementation(resolveTo("127.0.0.1"));
    fetchSpy.mockResolvedValueOnce(redirect(`http://internal.test:${port}/`));
    await expect(
      safeFetch("https://example.com/", OPTIONS),
    ).rejects.toBeInstanceOf(BlockedUrlError);
    expect(hits).toEqual([]);
  });

  it("does not extend trust to where a trusted origin redirects", async () => {
    await expect(
      safeFetch(`${origin}/to-metadata`, { ...OPTIONS, trustedOrigin: origin }),
    ).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("stops after five redirects", async () => {
    for (let i = 0; i < 6; i++)
      fetchSpy.mockResolvedValueOnce(redirect("/next"));
    await expect(safeFetch("https://example.com/", OPTIONS)).rejects.toThrow(
      "Too many redirects",
    );
    expect(fetchSpy).toHaveBeenCalledTimes(6);
  });

  it("follows relative redirects between public hosts", async () => {
    fetchSpy.mockResolvedValueOnce(redirect("/page")).mockResolvedValueOnce(
      new Response("hi", {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );
    const result = await safeFetch("https://example.com/start", OPTIONS);
    expect(String(fetchSpy.mock.calls[1]?.[0])).toBe(
      "https://example.com/page",
    );
    expect(result).toMatchObject({
      ok: true,
      status: 200,
      contentType: "text/html; charset=utf-8",
    });
    expect(result.body.toString()).toBe("hi");
  });

  it("reaches a trusted private origin and reports HTTP errors", async () => {
    const trusted = { ...OPTIONS, trustedOrigin: origin };
    expect((await safeFetch(`${origin}/`, trusted)).body.toString()).toBe(
      "hello",
    );
    expect(await safeFetch(`${origin}/missing`, trusted)).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it.each(["/big", "/bomb"])("rejects an oversized body (%s)", async (path) => {
    await expect(
      safeFetch(`${origin}${path}`, { ...OPTIONS, trustedOrigin: origin }),
    ).rejects.toBeInstanceOf(ResponseTooLargeError);
  });

  it("times out", async () => {
    await expect(
      safeFetch(`${origin}/slow`, {
        timeoutMs: 100,
        maxBytes: 10,
        trustedOrigin: origin,
      }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
