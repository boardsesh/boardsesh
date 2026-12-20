import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const apiOrigin = 'https://api.appstoreconnect.apple.com';
const maximumSegmentBytes = 20 * 1024 * 1024;
type Fetcher = typeof fetch;
export type AnalyticsFailure = 'forbidden' | 'authentication-failed' | 'transport-error' | 'schema-error';

export class AppleAnalyticsError extends Error {
  readonly state: AnalyticsFailure;

  constructor(state: AnalyticsFailure, message: string) {
    super(message);
    this.state = state;
  }
}

export interface AnalyticsResource {
  id: string;
  type: string;
  attributes: Record<string, unknown>;
}

export function resource(input: unknown, expectedType: string): AnalyticsResource {
  const record = object(input);
  if (record.type !== expectedType || typeof record.id !== 'string' || !record.id) {
    throw new AppleAnalyticsError('schema-error', `Invalid Apple ${expectedType} resource.`);
  }
  return { id: record.id, type: expectedType, attributes: object(record.attributes) };
}

export function object(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new AppleAnalyticsError('schema-error', 'Apple returned an unexpected response shape.');
  }
  return input as Record<string, unknown>;
}

export function textAttribute(entry: AnalyticsResource, key: string): string {
  const attribute = entry.attributes[key];
  if (typeof attribute !== 'string' || !attribute) {
    throw new AppleAnalyticsError('schema-error', `Apple ${entry.type} is missing ${key}.`);
  }
  return attribute;
}

export function appleApiUrl(path: string): string {
  const url = new URL(path, apiOrigin);
  if (url.origin !== apiOrigin || url.username || url.password || !url.pathname.startsWith('/v1/')) {
    throw new AppleAnalyticsError('schema-error', 'Apple pagination left the approved API origin.');
  }
  return url.href;
}

function segmentUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new AppleAnalyticsError('schema-error', 'Apple returned an invalid segment URL.');
  }
  const appleHost = url.hostname.endsWith('.apple.com');
  const s3Host = /^[a-z0-9.-]+\.s3[.-][a-z0-9.-]+\.amazonaws\.com$/.test(url.hostname);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || (!appleHost && !s3Host)) {
    throw new AppleAnalyticsError('schema-error', 'Apple segment download host is not approved.');
  }
  return url.href;
}

export class AppleAnalyticsClient {
  private readonly token: string;
  private readonly fetcher: Fetcher;
  private readonly pause: (milliseconds: number) => Promise<void>;

  constructor(
    token: string,
    fetcher: Fetcher = fetch,
    pause: (milliseconds: number) => Promise<void> = (milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds)),
  ) {
    this.token = token;
    this.fetcher = fetcher;
    this.pause = pause;
  }

  private async json(path: string, body?: unknown): Promise<Record<string, unknown>> {
    const url = appleApiUrl(path);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetcher(url, {
          method: body === undefined ? 'GET' : 'POST',
          headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new AppleAnalyticsError('transport-error', 'Apple analytics API request failed.');
      }
      if (response.status === 403) {
        throw new AppleAnalyticsError('forbidden', 'Apple denied analytics access; verify the API key role.');
      }
      if (response.status === 401) {
        throw new AppleAnalyticsError('authentication-failed', 'Apple rejected the analytics credentials.');
      }
      if (body === undefined && (response.status === 429 || response.status >= 500) && attempt < 2) {
        await response.body?.cancel();
        await this.pause(1000 * 2 ** attempt);
        continue;
      }
      if (!response.ok) {
        throw new AppleAnalyticsError('transport-error', `Apple analytics API returned HTTP ${response.status}.`);
      }
      try {
        return object(await response.json());
      } catch {
        throw new AppleAnalyticsError('schema-error', 'Apple analytics API returned invalid JSON.');
      }
    }
    throw new AppleAnalyticsError('transport-error', 'Apple analytics API retry budget exhausted.');
  }

  async single(path: string, expectedType: string): Promise<AnalyticsResource> {
    return resource((await this.json(path)).data, expectedType);
  }

  async collection(path: string, expectedType: string): Promise<AnalyticsResource[]> {
    const resources: AnalyticsResource[] = [];
    const identifiers = new Set<string>();
    const visited = new Set<string>();
    let next: string | null = path;
    for (let page = 0; next !== null && page < 20; page += 1) {
      const url = appleApiUrl(next);
      if (visited.has(url)) {
        throw new AppleAnalyticsError('schema-error', 'Apple pagination repeated a page.');
      }
      visited.add(url);
      const response = await this.json(url);
      if (!Array.isArray(response.data)) {
        throw new AppleAnalyticsError('schema-error', 'Apple analytics collection is missing its resource list.');
      }
      for (const candidate of response.data) {
        const entry = resource(candidate, expectedType);
        if (identifiers.has(entry.id)) {
          throw new AppleAnalyticsError('schema-error', 'Apple pagination repeated a resource.');
        }
        identifiers.add(entry.id);
        resources.push(entry);
      }
      const links = response.links === undefined ? {} : object(response.links);
      if (links.next !== undefined && links.next !== null && typeof links.next !== 'string') {
        throw new AppleAnalyticsError('schema-error', 'Apple pagination returned an invalid next link.');
      }
      next = typeof links.next === 'string' && links.next !== '' ? links.next : null;
    }
    if (next !== null) {
      throw new AppleAnalyticsError('schema-error', 'Apple pagination exceeded 20 pages.');
    }
    return resources;
  }

  async initialize(appId: string): Promise<void> {
    const response = await this.json('/v1/analyticsReportRequests', {
      data: {
        type: 'analyticsReportRequests',
        attributes: { accessType: 'ONGOING' },
        relationships: { app: { data: { type: 'apps', id: appId } } },
      },
    });
    resource(response.data, 'analyticsReportRequests');
  }

  async download(segment: AnalyticsResource): Promise<string> {
    const url = segmentUrl(textAttribute(segment, 'url'));
    const checksum = textAttribute(segment, 'checksum').toLowerCase();
    const size = segment.attributes.sizeInBytes;
    if (!/^[a-f0-9]{32}$/.test(checksum) || !Number.isSafeInteger(size) || (size as number) <= 0) {
      throw new AppleAnalyticsError('schema-error', 'Apple segment checksum or size uses an unsupported format.');
    }
    if ((size as number) > maximumSegmentBytes) {
      throw new AppleAnalyticsError('schema-error', 'Apple segment exceeds the 20 MiB download limit.');
    }
    let response: Response;
    try {
      // Signed downloads never receive the ASC bearer token and never follow redirects.
      response = await this.fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new AppleAnalyticsError('transport-error', 'Apple report download failed.');
    }
    if (!response.ok || !response.body) {
      throw new AppleAnalyticsError('transport-error', `Apple report download returned HTTP ${response.status}.`);
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) {
          break;
        }
        bytes += chunk.value.length;
        if (bytes > maximumSegmentBytes || bytes > (size as number)) {
          await reader.cancel();
          throw new AppleAnalyticsError('schema-error', 'Apple report download exceeds its declared size.');
        }
        chunks.push(chunk.value);
      }
    } catch (error) {
      if (error instanceof AppleAnalyticsError) {
        throw error;
      }
      throw new AppleAnalyticsError('transport-error', 'Apple report download was incomplete.');
    }
    const compressed = Buffer.concat(chunks);
    if (bytes !== size || createHash('md5').update(compressed).digest('hex') !== checksum) {
      throw new AppleAnalyticsError('schema-error', 'Apple report download failed size or checksum verification.');
    }
    try {
      return gunzipSync(compressed, { maxOutputLength: 64 * 1024 * 1024 }).toString('utf8');
    } catch {
      throw new AppleAnalyticsError('schema-error', 'Apple report is not a valid bounded gzip payload.');
    }
  }
}
