import dns from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";

import { Agent, fetch, type Response } from "undici";

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** The URL points somewhere user-supplied URLs are not allowed to reach. */
export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedUrlError";
  }
}

export class ResponseTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Response is larger than the ${maxBytes}-byte limit`);
    this.name = "ResponseTooLargeError";
  }
}

const blockedV4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, incl. cloud metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, incl. broadcast
] as const) {
  blockedV4.addSubnet(network, prefix, "ipv4");
}

// Only global unicast space is reachable, which already excludes loopback,
// link-local, unique-local, multicast, NAT64 and IPv4-mapped addresses. The
// ranges below are inside it but can embed or tunnel to an IPv4 address.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const blockedV6 = new BlockList();
blockedV6.addSubnet("2001::", 23, "ipv6"); // IETF assignments, incl. Teredo
blockedV6.addSubnet("2001:db8::", 32, "ipv6"); // documentation
blockedV6.addSubnet("2002::", 16, "ipv6"); // 6to4

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address, "ipv4");
  if (family === 6)
    return globalV6.check(address, "ipv6") && !blockedV6.check(address, "ipv6");
  return false;
}

function blockedHost(hostname: string): BlockedUrlError {
  return new BlockedUrlError(`This address is not allowed: ${hostname}`);
}

/**
 * DNS lookup that fails when any resolved address is not public. Used as the
 * socket's own lookup, so the address that was checked is the one connected to
 * and a name can't rebind to a private address between check and connect.
 */
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const [first] = addresses;
    if (!first || !addresses.every((entry) => isPublicAddress(entry.address))) {
      return callback(blockedHost(hostname), "");
    }
    if (options.all) return callback(null, addresses);
    return callback(null, first.address, first.family);
  });
};

const publicOnlyAgent = new Agent({ connect: { lookup: publicOnlyLookup } });

/** Checks everything about a URL that doesn't need DNS. */
function parseHttpUrl(rawUrl: string | URL): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new BlockedUrlError("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BlockedUrlError("Only http and https URLs are allowed");
  }
  return url;
}

// Sockets skip the lookup function for literal IPs, so those are checked here.
// The URL parser has already normalised forms like 0x7f.1 and 2130706433.
function assertPublicLiteral(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) === 0) return false;
  if (!isPublicAddress(host)) throw blockedHost(host);
  return true;
}

/**
 * Rejects a URL that isn't http(s) or doesn't resolve to public addresses. Use
 * before handing a URL to a third party; our own requests should go through
 * `safeFetch`, which also enforces this when it connects.
 */
export async function assertPublicUrl(rawUrl: string): Promise<void> {
  const url = parseHttpUrl(rawUrl);
  if (assertPublicLiteral(url)) return;
  await new Promise<void>((resolve, reject) => {
    publicOnlyLookup(url.hostname, { all: true }, (err) =>
      err ? reject(err) : resolve(),
    );
  });
}

export interface SafeFetchOptions {
  /** Budget for the whole request: redirects and body included. */
  readonly timeoutMs: number;
  /** Cap on the decompressed body. */
  readonly maxBytes: number;
  readonly headers?: Record<string, string>;
  /**
   * An origin we operate (e.g. Supabase Storage) that may resolve to a private
   * address. Never derive this from user input.
   */
  readonly trustedOrigin?: string;
}

export interface SafeFetchResult {
  readonly ok: boolean;
  readonly status: number;
  readonly contentType: string;
  readonly body: Buffer;
}

async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the stream and closes the connection.
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new ResponseTooLargeError(maxBytes);
    chunks.push(chunk);
  }
  // Not Buffer.concat: it may use Node's shared pool, and parsers such as pdf.js
  // can take ownership of the underlying ArrayBuffer.
  const body = Buffer.alloc(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/**
 * GET for URLs that users control. Every hop must be http(s) and connect to a
 * public address, and the body is capped at `maxBytes`.
 */
export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResult> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = parseHttpUrl(rawUrl);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const trusted = url.origin === options.trustedOrigin;
    if (!trusted) assertPublicLiteral(url);

    let response: Response;
    try {
      response = await fetch(url, {
        headers: options.headers,
        redirect: "manual",
        signal,
        ...(trusted ? {} : { dispatcher: publicOnlyAgent }),
      });
    } catch (err) {
      // undici reports connection failures as "fetch failed" with a cause.
      if (err instanceof Error && err.cause instanceof BlockedUrlError)
        throw err.cause;
      throw err;
    }

    const location = REDIRECT_STATUSES.has(response.status)
      ? response.headers.get("location")
      : null;
    if (location === null) {
      return {
        ok: response.ok,
        status: response.status,
        contentType: response.headers.get("content-type") ?? "",
        body: await readCapped(response, options.maxBytes),
      };
    }

    await response.body?.cancel();
    if (!URL.canParse(location, url))
      throw new BlockedUrlError("Invalid redirect");
    url = parseHttpUrl(new URL(location, url));
  }

  throw new BlockedUrlError(`Too many redirects (limit ${MAX_REDIRECTS})`);
}
