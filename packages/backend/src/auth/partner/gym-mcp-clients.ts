import { AsyncLocalStorage } from 'node:async_hooks';
import {
  createCimdClientDiscovery,
  isCimdClientIdUrlCandidate,
  validateCimdMetadata,
  validateClientIdUrl,
} from '@better-auth/cimd';
import type { ClientDiscovery, ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import { APIError } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import { getDomain } from 'tldts';
import { oauthClient, oauthMcpClientPolicy } from '@boardsesh/db/schema/auth';
import {
  GYM_MCP_RESOURCE,
  GYM_MCP_SCOPES,
  GYM_MCP_DEFAULT_SCOPES,
  GYM_MCP_ADMIN_SCOPES,
  gymMcpAllowsClientMetadata,
  type GymMcpConfiguration,
} from '../../mcp/gyms/configuration';
import { getPublicHttps } from '../../services/partner-webhooks/transport';
import { validatePartnerAppLink, validatePartnerAppName } from './registration-rules';
import { createPartnerDatabaseHandle } from './transaction';
import type { PartnerDatabase } from './tables';

const MAX_DOCUMENT_BYTES = 5 * 1024;
const FETCH_TIMEOUT_MS = 5000;
/** ChatGPT and Claude both publish `max-age=300`; nothing is kept longer than that. */
const MAX_METADATA_CACHE_AGE_MS = 5 * 60_000;
const MAX_METADATA_CACHE_ENTRIES = 256;
const MAX_OUTSTANDING_NETWORK_PREPARATIONS = 16;

/**
 * Limits on fetching, all per process. A "site" is a registrable domain
 * (`attacker.example` for `a.b.attacker.example`, `x.github.io` for itself),
 * so subdomains and paths cannot spread one sender across many keys.
 */
export interface GymMcpMetadataFetchLimits {
  concurrent: number;
  queueLimit: number;
  queueDeadlineMs: number;
  concurrentPerSite: number;
  concurrentPerRequester: number;
  fetchesPerMinute: number;
  fetchesPerSitePerMinute: number;
  fetchesPerRequesterPerMinute: number;
  unreachableSiteMs: number;
  maxUnreachableSites: number;
  knownGoodMs: number;
  maxKnownGoodClients: number;
}

export const GYM_MCP_METADATA_FETCH_LIMITS: GymMcpMetadataFetchLimits = {
  /** Fetches running at once, everywhere. */
  concurrent: 4,
  /** Fetches waiting for one of those, and how long each may wait. */
  queueLimit: 8,
  queueDeadlineMs: 1000,
  /** Fetches to one site running at once. */
  concurrentPerSite: 2,
  /** Fetches one address group may have running or waiting. Joining a fetch of the same client id is free. */
  concurrentPerRequester: 1,
  fetchesPerMinute: 600,
  fetchesPerSitePerMinute: 300,
  fetchesPerRequesterPerMinute: 30,
  /** A site that timed out or could not be reached is not fetched again for this long. */
  unreachableSiteMs: 5 * 60_000,
  maxUnreachableSites: 1024,
  /** A client id whose document validated this recently is still fetched while its site is refused. */
  knownGoodMs: 24 * 60 * 60_000,
  maxKnownGoodClients: 1024,
};

class InvalidGymMcpMetadata extends Error {}

/**
 * What preparing a request decided. `prepared` carries the checked document
 * the OAuth operation reads; `refused` is the whole answer.
 */
export type GymMcpMetadataPreparation =
  | { kind: 'not-metadata-client' }
  | { kind: 'prepared'; clientId: string; document: string }
  | { kind: 'refused'; response: Response };

export const NOT_A_METADATA_CLIENT: GymMcpMetadataPreparation = { kind: 'not-metadata-client' };

export interface GymMcpClientDiscovery {
  discovery: ClientDiscovery;
  /**
   * Fetches and checks the metadata document a request's `client_id` names.
   * This is the only network I/O, so call it before taking an admission permit
   * or opening a transaction. `requester` is the caller's address group; it may
   * have one fetch in flight.
   */
  prepareMetadata(request: Request, requester?: string): Promise<GymMcpMetadataPreparation>;
  /** Runs the OAuth operation with an already prepared document. No network I/O. */
  runPrepared(preparation: GymMcpMetadataPreparation, work: () => Promise<Response>): Promise<Response>;
  /** Both steps, for a caller that holds nothing shared while it waits. */
  withPreparedMetadata(request: Request, work: () => Promise<Response>, requester?: string): Promise<Response>;
}

function refused(response: Response): GymMcpMetadataPreparation {
  return { kind: 'refused', response };
}

function invalidClient(): Response {
  return Response.json(
    { error: 'invalid_client', error_description: 'The assistant client identity could not be verified.' },
    {
      status: 400,
      headers: { 'cache-control': 'no-store' },
    },
  );
}

function unavailableClient(retryAfterSeconds = 2): Response {
  return Response.json(
    { error: 'temporarily_unavailable', error_description: 'Assistant sign-in is busy. Try again shortly.' },
    {
      status: 503,
      headers: { 'cache-control': 'no-store', 'retry-after': String(retryAfterSeconds) },
    },
  );
}

function requesterLimited(retryAfterSeconds: number): Response {
  return Response.json(
    {
      error: 'rate_limited',
      error_description: 'Too many assistant sign-ins from this address at once. Try again shortly.',
    },
    {
      status: 429,
      headers: { 'cache-control': 'no-store', 'retry-after': String(retryAfterSeconds) },
    },
  );
}

/** ChatGPT publishes both supported methods and a legacy JWT preference; negotiate our supported public method. */
function publicClientMetadata(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || !('token_endpoint_auth_methods_supported' in raw)) return raw;
  const methods = raw.token_endpoint_auth_methods_supported;
  if (
    !Array.isArray(methods) ||
    !methods.every((method: unknown) => typeof method === 'string') ||
    !methods.includes('none')
  )
    return raw;
  const normalized = { ...raw } as Record<string, unknown>;
  normalized.token_endpoint_auth_method = 'none';
  // No key retrieval or JWT verification occurs for the negotiated public client.
  delete normalized.jwks;
  delete normalized.jwks_uri;
  return normalized;
}

/**
 * The fields the consent screen shows follow the partner app rules: a name that
 * neither uses nor imitates Boardsesh or a board brand, and links that do not
 * point at boardsesh.com. A document named "Boardsesh Gym Assistant" is refused.
 */
function presentableOnConsentScreen(metadata: Record<string, unknown>): boolean {
  try {
    if (metadata.client_name !== undefined) validatePartnerAppName(metadata.client_name);
    for (const [field, link] of [
      ['client_uri', metadata.client_uri],
      ['policy_uri', metadata.policy_uri],
      ['tos_uri', metadata.tos_uri],
    ] as const) {
      if (link !== undefined) validatePartnerAppLink(link, field);
    }
    return true;
  } catch {
    return false;
  }
}

/** Bounded shared-cache freshness. Ambiguous cache directives always revalidate. */
function metadataFreshnessMs(headers: Headers, now: number): number {
  const directives = new Map<string, string | undefined>();
  for (const field of (headers.get('cache-control') ?? '').split(',')) {
    const [rawName, rawDuration] = field.trim().split('=');
    if (!rawName) continue;
    const name = rawName.toLowerCase();
    if (directives.has(name)) return 0;
    directives.set(name, rawDuration?.replace(/^"|"$/g, ''));
  }
  if (
    ['no-store', 'private', 'no-cache'].some((name) => directives.has(name)) ||
    headers
      .get('vary')
      ?.split(',')
      .some((name) => name.trim() === '*')
  )
    return 0;
  const lifetimeName = directives.has('s-maxage') ? 's-maxage' : directives.has('max-age') ? 'max-age' : undefined;
  const lifetime = lifetimeName ? directives.get(lifetimeName) : undefined;
  const age = Number(headers.get('age') ?? '0');
  if (!Number.isFinite(age) || age < 0) return 0;
  if (lifetimeName !== undefined) {
    if (lifetime === undefined || !/^\d+$/.test(lifetime)) return 0;
    return Math.max(0, Math.min(MAX_METADATA_CACHE_AGE_MS, (Number(lifetime) - age) * 1000));
  }
  const expires = headers.get('expires');
  if (expires) {
    const expiration = Date.parse(expires);
    return Number.isFinite(expiration) ? Math.max(0, Math.min(MAX_METADATA_CACHE_AGE_MS, expiration - now)) : 0;
  }
  return MAX_METADATA_CACHE_AGE_MS;
}

async function requestClientId(request: Request): Promise<string | null> {
  const url = new URL(request.url);
  if (request.method === 'GET') return url.searchParams.get('client_id');
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return new URLSearchParams(await request.clone().text()).get('client_id');
  }
  if (contentType.includes('application/json') && url.pathname.endsWith('/consent')) {
    const body: unknown = await request.clone().json();
    if (typeof body !== 'object' || body === null || !('oauth_query' in body) || typeof body.oauth_query !== 'string')
      return null;
    return new URLSearchParams(body.oauth_query).get('client_id');
  }
  return null;
}

/** The registrable domain a client id lives on, or its host when it has none (an IP address). */
function siteOf(clientId: string): string {
  const { hostname } = new URL(clientId);
  return getDomain(hostname, { allowPrivateDomains: true }) ?? hostname;
}

/**
 * Checks a client id needs before anything is fetched: the CIMD URL rules, the
 * pilot origin list, and port 443, the only port the transport connects to.
 */
function fetchableClientId(configuration: GymMcpConfiguration | undefined, clientId: string): boolean {
  if (clientId.length > 2048 || validateClientIdUrl(clientId)) return false;
  if (!gymMcpAllowsClientMetadata(configuration, clientId)) return false;
  return new URL(clientId).port === '';
}

/** The bytes of a document under the size cap. A transport failure mid-body is reported as such. */
async function readMetadataBody(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new InvalidGymMcpMetadata('Missing client metadata');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_DOCUMENT_BYTES) throw new InvalidGymMcpMetadata('Client metadata is too large');
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** The default transport: the webhook rules, as a `ClientMetadataResourceFetch`. */
const fetchClientMetadataDocument: ClientMetadataResourceFetch = (input, init) =>
  getPublicHttps(input instanceof Request ? input.url : String(input), {
    signal: init?.signal ?? undefined,
    headers: Object.fromEntries(new Headers(init?.headers).entries()),
  });

/**
 * One fetch's result.
 * - `unreachable`: it timed out, or no connection could be made. The site is refused for a while.
 * - `unavailable`: the site answered 429 or 5xx. Only this request is refused.
 * - `busy`: a limit on fetching refused it before any network I/O.
 */
type FetchOutcome =
  | { kind: 'document'; document: string; lifetimeMs: number }
  | { kind: 'invalid' }
  | { kind: 'unreachable' }
  | { kind: 'unavailable' }
  | { kind: 'busy' };

/** A small FIFO of fetch slots with a short wait, so a burst queues briefly and is then refused. */
function createFetchSlots(limit: number, queueLimit: number, queueDeadlineMs: number) {
  let running = 0;
  const waiters: Array<{ grant: (granted: boolean) => void; deadline: ReturnType<typeof setTimeout> }> = [];
  function releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      running -= 1;
      const next = waiters.shift();
      if (!next) return;
      clearTimeout(next.deadline);
      running += 1;
      next.grant(true);
    };
  }
  return {
    acquire(): Promise<(() => void) | null> {
      if (running < limit && waiters.length === 0) {
        running += 1;
        return Promise.resolve(releaser());
      }
      if (waiters.length >= queueLimit) return Promise.resolve(null);
      return new Promise((resolve) => {
        const waiter = {
          grant: (granted: boolean) => resolve(granted ? releaser() : null),
          deadline: setTimeout(() => {
            waiters.splice(waiters.indexOf(waiter), 1);
            waiter.grant(false);
          }, queueDeadlineMs),
        };
        waiter.deadline.unref();
        waiters.push(waiter);
      });
    },
  };
}

/** Insertion-ordered map trimmed from the oldest end. */
function setBounded<Value>(map: Map<string, Value>, key: string, value: Value, maxEntries: number) {
  map.delete(key);
  while (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

/**
 * The SDK validates and stores CIMD records. Its fetch seam reads only this
 * request's already fetched document, so no plugin path can fetch while an
 * OAuth transaction is open or an admission permit is held. Public clients
 * never supply JWKS or secrets.
 */
export function createGymMcpClientDiscovery(
  database: PartnerDatabase,
  {
    fetchMetadata = fetchClientMetadataDocument,
    configuration,
    limits = GYM_MCP_METADATA_FETCH_LIMITS,
  }: {
    fetchMetadata?: ClientMetadataResourceFetch;
    configuration?: GymMcpConfiguration;
    limits?: GymMcpMetadataFetchLimits;
  } = {},
): GymMcpClientDiscovery {
  const databaseHandle = createPartnerDatabaseHandle(database);
  const prepared = new AsyncLocalStorage<{ clientId: string; document: string }>();
  const fetchSlots = createFetchSlots(limits.concurrent, limits.queueLimit, limits.queueDeadlineMs);
  let outstandingNetworkPreparations = 0;
  const activeSites = new Map<string, number>();
  const activeRequesters = new Map<string, number>();
  const fetchStarts: Array<{ site: string; requester: string | undefined; timestamp: number }> = [];
  const documents = new Map<string, { document: string; expiresAt: number }>();
  const unreachableSites = new Map<string, number>();
  const knownGoodClients = new Map<string, number>();
  /** One fetch per client id at a time; a second request for it waits on the first. */
  const inflight = new Map<string, Promise<FetchOutcome>>();

  const validatedFetch: ClientMetadataResourceFetch = async (input) => {
    const requestedUrl = input instanceof Request ? input.url : String(input);
    const snapshot = prepared.getStore();
    if (!snapshot || requestedUrl !== snapshot.clientId) throw new Error('Client metadata was not prepared');
    return new Response(snapshot.document, {
      status: 200,
      // Every OAuth interaction prepares a fresh bounded response. Never let
      // the plugin turn an earlier document into authority for this request.
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  };
  const cimd = createCimdClientDiscovery({
    fetchClientMetadataResource: validatedFetch,
    isMetadataDocumentUrlAllowed: (clientId) => gymMcpAllowsClientMetadata(configuration, clientId),
    metadataProfile: 'mcp-2026-07-28',
    originBoundFields: ['post_logout_redirect_uris'],
    metadataRevalidationInterval: 0,
    maxCacheEntries: 100,
    metadataFetchPolicy: {
      maximumConcurrentFetches: limits.concurrent,
      maximumConcurrentFetchesPerOrigin: limits.concurrentPerSite,
      maximumFetchesPerMinute: limits.fetchesPerMinute,
      maximumFetchesPerOriginPerMinute: limits.fetchesPerSitePerMinute,
    },
  });
  const discovery: ClientDiscovery = {
    ...cimd,
    async resolve(context, clientId, existing) {
      const snapshot = prepared.getStore();
      if (!gymMcpAllowsClientMetadata(configuration, clientId) || !snapshot || snapshot.clientId !== clientId) {
        throw new APIError('BAD_REQUEST', {
          error: 'invalid_client',
          error_description: 'Client metadata was not verified.',
        });
      }
      // Provider registration defaults also affect admin-created training
      // clients. Apply these defaults only inside this discovery's context.
      const originalGetPlugin = context.context.getPlugin.bind(context.context);
      const getPlugin = ((pluginId: string) => {
        const plugin = originalGetPlugin(pluginId);
        return pluginId === 'oauth-provider' && plugin && 'options' in plugin
          ? { ...plugin, options: { ...plugin.options, ...GYM_MCP_REGISTRATION_DEFAULTS } }
          : plugin;
      }) as typeof context.context.getPlugin;
      const discoveryContext = { ...context, context: { ...context.context, getPlugin } };
      const client = await cimd.resolve(discoveryContext, clientId, existing);
      if (!client) return null;
      if (client.tokenEndpointAuthMethod !== 'none' || client.jwks || client.jwksUri) {
        throw new APIError('BAD_REQUEST', {
          error: 'invalid_client',
          error_description: 'Assistant clients must use PKCE without a shared secret.',
        });
      }
      await databaseHandle
        .update(oauthClient)
        .set({ requirePKCE: true, skipConsent: false, scopes: [...GYM_MCP_SCOPES] })
        .where(eq(oauthClient.clientId, clientId));
      // This is part of the same transaction as client creation. The CIMD
      // callback is best-effort, so it cannot establish required policy.
      await databaseHandle.insert(oauthMcpClientPolicy).values({ clientId }).onConflictDoNothing();
      const [policy] = await databaseHandle
        .select()
        .from(oauthMcpClientPolicy)
        .where(eq(oauthMcpClientPolicy.clientId, clientId));
      if (!policy || policy.suspendedAt) {
        throw new APIError('FORBIDDEN', {
          error: 'access_denied',
          error_description: 'This assistant cannot be connected.',
        });
      }
      // This is the server-owned capability ceiling, not a user's grant.
      // Existing tokens and consents retain their original scope lists.
      return { ...client, scopes: [...GYM_MCP_SCOPES], requirePKCE: true, skipConsent: false };
    },
  };

  /** Milliseconds the site stays refused, or 0. A client id that validated recently is never refused for its site. */
  function siteRefusedFor(site: string, clientId: string, now: number): number {
    const until = unreachableSites.get(site);
    if (until === undefined) return 0;
    if (until <= now) {
      unreachableSites.delete(site);
      return 0;
    }
    const goodUntil = knownGoodClients.get(clientId);
    return goodUntil !== undefined && goodUntil > now ? 0 : until - now;
  }

  function pruneFetchStarts(now: number) {
    while (fetchStarts[0] && fetchStarts[0].timestamp <= now - 60_000) fetchStarts.shift();
  }

  function holdRequesterPlace(requester: string | undefined): () => void {
    if (requester === undefined) return () => undefined;
    activeRequesters.set(requester, (activeRequesters.get(requester) ?? 0) + 1);
    return () => {
      const remaining = (activeRequesters.get(requester) ?? 1) - 1;
      if (remaining <= 0) activeRequesters.delete(requester);
      else activeRequesters.set(requester, remaining);
    };
  }

  /** Network I/O for one document under one deadline. Never throws. */
  async function fetchOnce(clientId: string): Promise<FetchOutcome> {
    // The transport's DNS lookup has its own deadline; this caps lookups a
    // caller has already given up on until they really settle.
    if (outstandingNetworkPreparations >= MAX_OUTSTANDING_NETWORK_PREPARATIONS) return { kind: 'busy' };
    const controller = new AbortController();
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<FetchOutcome>((resolve) => {
      deadlineTimer = setTimeout(() => {
        controller.abort();
        resolve({ kind: 'unreachable' });
      }, FETCH_TIMEOUT_MS);
      deadlineTimer.unref();
    });
    outstandingNetworkPreparations += 1;
    const fetchAndCheck = async (): Promise<FetchOutcome> => {
      let response: Response;
      try {
        response = await fetchMetadata(clientId, {
          method: 'GET',
          redirect: 'error',
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
      } catch {
        return { kind: 'unreachable' };
      }
      if (response.status === 429 || response.status >= 500) {
        await response.body?.cancel().catch(() => undefined);
        return { kind: 'unavailable' };
      }
      if (
        response.status !== 200 ||
        !/^application\/(?:[a-z0-9!#$&^_.+-]+\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')
      ) {
        await response.body?.cancel().catch(() => undefined);
        return { kind: 'invalid' };
      }
      let rawDocument: string;
      try {
        rawDocument = await readMetadataBody(response);
      } catch (error) {
        return error instanceof InvalidGymMcpMetadata ? { kind: 'invalid' } : { kind: 'unreachable' };
      }
      let parsed: unknown;
      try {
        parsed = publicClientMetadata(JSON.parse(rawDocument) as unknown);
      } catch {
        return { kind: 'invalid' };
      }
      const validation = validateCimdMetadata(clientId, parsed, {
        metadataProfile: 'mcp-2026-07-28',
        originBoundFields: ['post_logout_redirect_uris'],
      });
      if (
        !validation.valid ||
        (validation.metadata.token_endpoint_auth_method ?? 'none') !== 'none' ||
        validation.metadata.jwks ||
        validation.metadata.jwks_uri ||
        // The document as stored, not the validator's stripped copy.
        !presentableOnConsentScreen(parsed as Record<string, unknown>)
      )
        return { kind: 'invalid' };
      if (controller.signal.aborted) return { kind: 'unreachable' };
      return {
        kind: 'document',
        document: JSON.stringify(parsed),
        lifetimeMs: metadataFreshnessMs(response.headers, Date.now()),
      };
    };
    // Never rejects: anything unexpected in checking a document refuses it.
    const networkPreparation = fetchAndCheck().catch((): FetchOutcome => ({ kind: 'invalid' }));
    void networkPreparation.then(() => {
      outstandingNetworkPreparations -= 1;
    });
    try {
      return await Promise.race([networkPreparation, deadline]);
    } finally {
      clearTimeout(deadlineTimer);
      controller.abort();
    }
  }

  /** Waits for a fetch slot, re-checks the site, fetches, and records what the site did. */
  async function fetchWithSlot(clientId: string, site: string, requester: string | undefined): Promise<FetchOutcome> {
    const releaseSlot = await fetchSlots.acquire();
    if (!releaseSlot) return { kind: 'busy' };
    try {
      const now = Date.now();
      pruneFetchStarts(now);
      // Another fetch may have found the site unreachable while this one waited.
      if (siteRefusedFor(site, clientId, now) > 0) return { kind: 'unreachable' };
      if (
        (activeSites.get(site) ?? 0) >= limits.concurrentPerSite ||
        fetchStarts.length >= limits.fetchesPerMinute ||
        fetchStarts.filter((entry) => entry.site === site).length >= limits.fetchesPerSitePerMinute
      )
        return { kind: 'busy' };
      fetchStarts.push({ site, requester, timestamp: now });
      activeSites.set(site, (activeSites.get(site) ?? 0) + 1);
      let outcome: FetchOutcome;
      try {
        outcome = await fetchOnce(clientId);
      } finally {
        const remaining = (activeSites.get(site) ?? 1) - 1;
        if (remaining <= 0) activeSites.delete(site);
        else activeSites.set(site, remaining);
      }
      const settledAt = Date.now();
      if (outcome.kind === 'unreachable') {
        setBounded(unreachableSites, site, settledAt + limits.unreachableSiteMs, limits.maxUnreachableSites);
      } else if (outcome.kind === 'document') {
        setBounded(knownGoodClients, clientId, settledAt + limits.knownGoodMs, limits.maxKnownGoodClients);
        if (outcome.lifetimeMs > 0) {
          setBounded(
            documents,
            clientId,
            { document: outcome.document, expiresAt: settledAt + outcome.lifetimeMs },
            MAX_METADATA_CACHE_ENTRIES,
          );
        }
      }
      return outcome;
    } finally {
      releaseSlot();
    }
  }

  function toPreparation(clientId: string, site: string, outcome: FetchOutcome): GymMcpMetadataPreparation {
    switch (outcome.kind) {
      case 'document':
        return { kind: 'prepared', clientId, document: outcome.document };
      case 'invalid':
        return refused(invalidClient());
      case 'unreachable': {
        const refusedFor = siteRefusedFor(site, clientId, Date.now());
        return refused(unavailableClient(Math.max(2, Math.ceil(refusedFor / 1000))));
      }
      case 'unavailable':
      case 'busy':
        return refused(unavailableClient());
    }
  }

  async function prepareMetadata(request: Request, requester?: string): Promise<GymMcpMetadataPreparation> {
    let clientId: string | null;
    try {
      clientId = await requestClientId(request);
    } catch {
      return refused(invalidClient());
    }
    if (!clientId || !isCimdClientIdUrlCandidate(clientId)) return NOT_A_METADATA_CLIENT;
    if (!fetchableClientId(configuration, clientId)) return refused(invalidClient());
    const now = Date.now();
    const cached = documents.get(clientId);
    if (cached && cached.expiresAt > now) {
      documents.delete(clientId);
      documents.set(clientId, cached);
      return { kind: 'prepared', clientId, document: cached.document };
    }
    documents.delete(clientId);
    const site = siteOf(clientId);

    const pending = inflight.get(clientId);
    if (pending) return toPreparation(clientId, site, await pending);

    const refusedFor = siteRefusedFor(site, clientId, now);
    if (refusedFor > 0) return refused(unavailableClient(Math.ceil(refusedFor / 1000)));
    if (requester !== undefined) {
      pruneFetchStarts(now);
      if ((activeRequesters.get(requester) ?? 0) >= limits.concurrentPerRequester) {
        return refused(requesterLimited(2));
      }
      const recent = fetchStarts.filter((entry) => entry.requester === requester);
      if (recent.length >= limits.fetchesPerRequesterPerMinute) {
        return refused(requesterLimited(Math.max(1, Math.ceil((recent[0].timestamp + 60_000 - now) / 1000))));
      }
    }

    const releaseRequesterPlace = holdRequesterPlace(requester);
    const flight = fetchWithSlot(clientId, site, requester).finally(() => {
      inflight.delete(clientId);
      releaseRequesterPlace();
    });
    inflight.set(clientId, flight);
    return toPreparation(clientId, site, await flight);
  }

  async function runPrepared(preparation: GymMcpMetadataPreparation, work: () => Promise<Response>): Promise<Response> {
    if (preparation.kind === 'refused') return preparation.response;
    if (preparation.kind === 'not-metadata-client') return work();
    return prepared.run({ clientId: preparation.clientId, document: preparation.document }, work);
  }

  return {
    discovery,
    prepareMetadata,
    runPrepared,
    async withPreparedMetadata(request, work, requester) {
      return runPrepared(await prepareMetadata(request, requester), work);
    },
  };
}

export const GYM_MCP_REGISTRATION_DEFAULTS = {
  clientRegistrationDefaultResources: [GYM_MCP_RESOURCE],
  clientRegistrationAllowedResources: [] as string[],
  clientRegistrationDefaultScopes: [...GYM_MCP_DEFAULT_SCOPES],
  clientRegistrationAllowedScopes: [...GYM_MCP_ADMIN_SCOPES],
};
