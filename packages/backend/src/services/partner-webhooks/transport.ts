import { resolveAddresses } from '../../lib/resolve-addresses';
import { request, type RequestOptions } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';

const forbidden = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  forbidden.addSubnet(address, prefix);
}
forbidden.addAddress('168.63.129.16'); // Azure's host-internal virtual service address.
forbidden.addSubnet('2001::', 23, 'ipv6'); // Special-purpose and transition ranges.
forbidden.addSubnet('2001:db8::', 32, 'ipv6');
forbidden.addSubnet('2002::', 16, 'ipv6'); // 6to4 can encode a private IPv4 target.
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

export class UnsafeWebhookUrlError extends Error {
  constructor() {
    super('Webhook URLs must use public HTTPS on port 443.');
    this.name = 'UnsafeWebhookUrlError';
  }
}

export function isPublicWebhookAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    return !forbidden.check(address, 'ipv4');
  }
  // Also rejects every IPv4-mapped address, including its hexadecimal forms.
  return family === 6 && globalIpv6.check(address, 'ipv6') && !forbidden.check(address, 'ipv6');
}

export function parseWebhookUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    if (rawUrl.length > 2048) {
      throw new UnsafeWebhookUrlError();
    }
    parsed = new URL(rawUrl);
  } catch {
    throw new UnsafeWebhookUrlError();
  }
  if (
    parsed.protocol !== 'https:' ||
    (parsed.port && parsed.port !== '443') ||
    parsed.username ||
    parsed.password ||
    parsed.hash
  ) {
    throw new UnsafeWebhookUrlError();
  }
  return parsed;
}

type Address = { address: string; family: number };
export type WebhookResolver = (hostname: string) => Promise<Address[]>;
/** Validate every answer and return the exact address the HTTPS connection must use. */
export async function resolveWebhookTarget(
  rawUrl: string,
  resolve: WebhookResolver = resolveAddresses,
): Promise<{ url: URL; address: Address }> {
  const url = parseWebhookUrl(rawUrl);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const literalFamily = isIP(hostname);
  const addresses = literalFamily ? [{ address: hostname, family: literalFamily }] : await resolve(hostname);
  if (
    addresses.length === 0 ||
    addresses.length > 32 ||
    addresses.some(({ address }) => !isPublicWebhookAddress(address))
  ) {
    throw new UnsafeWebhookUrlError();
  }
  return { url, address: addresses[0] };
}

/**
 * One attempt's whole budget: DNS, connect, TLS and the response headers. Honest
 * receivers answer in well under a second (production's 2xx all did), so five
 * seconds leaves room for a cold start without letting one endpoint hold a
 * delivery worker for long.
 */
export const WEBHOOK_DEADLINE_MS = 5_000;

export type WebhookResponse = {
  status: number;
  /** `Retry-After` in whole seconds when the receiver sent a readable one, else null. */
  retryAfterSeconds: number | null;
};

/** Seconds from a `Retry-After` header: delta-seconds or an HTTP date. Anything else is null. */
export function parseRetryAfter(value: string | string[] | undefined, now = Date.now()): number | null {
  const header = Array.isArray(value) ? value[0] : value;
  if (!header) {
    return null;
  }
  const trimmed = header.trim();
  if (/^\d{1,10}$/.test(trimmed)) {
    return Number(trimmed);
  }
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - now) / 1000));
}

/** DNS, TLS and response headers all share one deadline; redirects are returned, never followed. */
export async function postWebhook(
  rawUrl: string,
  rawBody: string,
  headers: Record<string, string>,
): Promise<WebhookResponse> {
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), WEBHOOK_DEADLINE_MS);
  deadline.unref();
  try {
    const target = await Promise.race([
      resolveWebhookTarget(rawUrl),
      new Promise<never>((_, reject) => {
        abort.signal.addEventListener('abort', () => reject(new Error('Webhook deadline exceeded')), { once: true });
      }),
    ]);
    if (abort.signal.aborted) {
      throw new Error('Webhook deadline exceeded');
    }
    const hostname = target.url.hostname.replace(/^\[|\]$/g, '');
    return await new Promise<WebhookResponse>((resolve, reject) => {
      const requestOptions: RequestOptions & { autoSelectFamily: boolean } = {
        protocol: 'https:',
        hostname,
        port: '443',
        path: `${target.url.pathname}${target.url.search}`,
        method: 'POST',
        agent: false,
        autoSelectFamily: false,
        servername: isIP(hostname) ? undefined : hostname,
        family: target.address.family,
        // TLS still verifies the original hostname; there is no second DNS resolution.
        lookup: (_hostname, _options, callback) => callback(null, target.address.address, target.address.family),
        signal: abort.signal,
        maxHeaderSize: 16 * 1024,
        headers: {
          ...headers,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(rawBody)),
        },
      };
      const outgoing = request(requestOptions, (response) => {
        const status = response.statusCode ?? 502;
        const retryAfterSeconds = parseRetryAfter(response.headers['retry-after']);
        // We only need the status line and headers. Never buffer a hostile endpoint's body.
        response.destroy();
        resolve({ status, retryAfterSeconds });
      });
      outgoing.once('error', reject);
      outgoing.end(rawBody);
    });
  } finally {
    clearTimeout(deadline);
  }
}

/** A status that carries no body, so the response is built without one. */
const BODYLESS_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);

/**
 * A GET under the webhook rules above: public HTTPS on port 443, every DNS
 * answer public and looked up on a cancellable resolver (never the libuv thread
 * pool), the connection pinned to the checked address, TLS verified against the
 * original host, and redirects returned, never followed. The body streams to the
 * caller, who bounds its size; `signal` bounds the time. Gym MCP client metadata
 * documents are fetched through this.
 *
 * Because the connection is pinned to an address from this answer, a lookup
 * where one family fails or hangs may go ahead with the other family's answers.
 */
export async function getPublicHttps(
  rawUrl: string,
  { signal, headers = {} }: { signal?: AbortSignal; headers?: Record<string, string> } = {},
  resolve: WebhookResolver = (hostname) => resolveAddresses(hostname, { tolerateOneFamily: true }),
): Promise<Response> {
  const target = await resolveWebhookTarget(rawUrl, resolve);
  signal?.throwIfAborted();
  const hostname = target.url.hostname.replace(/^\[|\]$/g, '');
  return new Promise<Response>((resolveResponse, reject) => {
    const requestOptions: RequestOptions & { autoSelectFamily: boolean } = {
      protocol: 'https:',
      hostname,
      port: '443',
      path: `${target.url.pathname}${target.url.search}`,
      method: 'GET',
      agent: false,
      autoSelectFamily: false,
      servername: isIP(hostname) ? undefined : hostname,
      family: target.address.family,
      lookup: (_hostname, _options, callback) => callback(null, target.address.address, target.address.family),
      signal,
      maxHeaderSize: 16 * 1024,
      headers,
    };
    const outgoing = request(requestOptions, (response) => {
      const status = response.statusCode ?? 502;
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (Array.isArray(value)) {
          for (const item of value) {
            responseHeaders.append(name, item);
          }
        } else if (value !== undefined) {
          responseHeaders.append(name, value);
        }
      }
      if (BODYLESS_STATUSES.has(status)) {
        response.resume();
      }
      const body = BODYLESS_STATUSES.has(status) ? null : (Readable.toWeb(response) as unknown as ReadableStream);
      try {
        resolveResponse(new Response(body, { status, headers: responseHeaders }));
      } catch (error) {
        // A status outside 200-599 cannot be a Response.
        response.destroy();
        reject(error);
      }
    });
    outgoing.once('error', reject);
    outgoing.end();
  });
}
