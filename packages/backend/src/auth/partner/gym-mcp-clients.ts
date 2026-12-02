import { AsyncLocalStorage } from 'node:async_hooks';
import {
  createCimdClientDiscovery,
  isCimdClientIdUrlCandidate,
  validateCimdMetadata,
  validateClientIdUrl,
} from '@better-auth/cimd';
import type { ClientDiscovery, ClientMetadataResourceFetch, SchemaClient, Scope } from '@better-auth/oauth-provider';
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
import { recordPartnerBusyRefusal } from '../../services/partner-busy-refusals';
import { logger } from '../../utils/logger';
import { validatePartnerAppLink, validatePartnerAppName } from './registration-rules';
import { createPartnerDatabaseHandle, PartnerRefusal } from './transaction';
import type { PartnerDatabase } from './tables';

const MAX_DOCUMENT_BYTES = 5 * 1024;
const FETCH_TIMEOUT_MS = 5000;
/** ChatGPT and Claude both publish `max-age=300`; nothing is kept longer than that. */
const MAX_METADATA_CACHE_AGE_MS = 5 * 60_000;
const MAX_METADATA_CACHE_ENTRIES = 256;
const MAX_OUTSTANDING_NETWORK_PREPARATIONS = 16;
/**
 * A stored metadata client whose document cannot be fetched right now keeps
 * working from its stored record for this long after its last good fetch.
 * Every use refreshes that record, so only a long outage reaches the limit.
 */
export const GYM_MCP_STALE_METADATA_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const SITE_REFUSAL_LOG_INTERVAL_MS = 60_000;
const INVALID_KNOWN_CLIENT_LOG_INTERVAL_MS = 60 * 60_000;

/**
 * Limits on fetching, all per process. A "site" is a registrable domain
 * (`attacker.example` for `a.b.attacker.example`, `x.github.io` for itself),
 * so subdomains and paths cannot spread one sender across many keys. In
 * `pilot`, where only listed origins are fetched, a site is refused by exact
 * client id instead, so junk paths cannot get the real client refused.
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
  failuresBeforeRefusingSite: number;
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
  /** Timeouts or failed connections in a row, each within `unreachableSiteMs` of the last, before a site is refused. */
  failuresBeforeRefusingSite: 3,
  /** A refused site is not fetched again for this long. */
  unreachableSiteMs: 5 * 60_000,
  maxUnreachableSites: 1024,
  /**
   * A client id whose document validated this recently in this process skips
   * the site refusal and the global and per-site budgets. After a restart a
   * stored client gets the same outcome from the stale fallback in `resolve`.
   */
  knownGoodMs: 24 * 60 * 60_000,
  maxKnownGoodClients: 1024,
};

class InvalidGymMcpMetadata extends Error {}

/** The check a fetched document failed. Logged when it was a stored client's. */
export type GymMcpMetadataCheck =
  | 'status'
  | 'content_type'
  | 'size'
  | 'json'
  | 'schema'
  | 'auth_method'
  | 'consent_screen';

/**
 * No fresh document. The OAuth operation, inside its permit, falls back to the
 * stored client when there is one: a stored client whose document could not be
 * fetched keeps working from its record; one whose document is now invalid is
 * refused, and that is logged.
 */
export type GymMcpUnverifiedMetadata =
  | { kind: 'unverified'; clientId: string; reason: 'invalid'; failedCheck: GymMcpMetadataCheck }
  | { kind: 'unverified'; clientId: string; reason: 'unavailable'; retryAfterSeconds: number };

/**
 * What preparing a request decided. `prepared` carries the checked document
 * the OAuth operation reads; `refused` is the whole answer.
 */
export type GymMcpMetadataPreparation =
  | { kind: 'not-metadata-client' }
  | { kind: 'prepared'; clientId: string; document: string }
  | GymMcpUnverifiedMetadata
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
 * - `unreachable`: it timed out, or no connection could be made. Repeated, the site is refused for a while.
 * - `unavailable`: the site answered 429 or 5xx. Only this request goes without a fresh document.
 * - `busy`: a limit on fetching refused it before any network I/O.
 */
type FetchOutcome =
  | { kind: 'document'; document: string; lifetimeMs: number }
  | { kind: 'invalid'; check: GymMcpMetadataCheck }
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

/** What `resolve` reads: this request's checked document, or why there is none. */
type PreparedSnapshot = Extract<GymMcpMetadataPreparation, { kind: 'prepared' }> | GymMcpUnverifiedMetadata;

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
  const prepared = new AsyncLocalStorage<PreparedSnapshot>();
  const fetchSlots = createFetchSlots(limits.concurrent, limits.queueLimit, limits.queueDeadlineMs);
  let outstandingNetworkPreparations = 0;
  const activeSites = new Map<string, number>();
  const activeRequesters = new Map<string, number>();
  const fetchStarts: Array<{ site: string; requester: string | undefined; timestamp: number }> = [];
  const documents = new Map<string, { document: string; expiresAt: number }>();
  /** Timeouts and failed connections in a row per refusal key, and when the last one was. */
  const unreachableStreaks = new Map<string, { failures: number; lastAt: number }>();
  const unreachableSites = new Map<string, number>();
  const knownGoodClients = new Map<string, number>();
  /** One fetch per client id at a time; a second request for it waits on the first. */
  const inflight = new Map<string, Promise<FetchOutcome>>();
  let lastSiteRefusalLogAt: number | undefined;
  let siteRefusalsNotLogged = 0;
  const lastInvalidKnownClientLogAt = new Map<string, number>();

  const validatedFetch: ClientMetadataResourceFetch = async (input) => {
    const requestedUrl = input instanceof Request ? input.url : String(input);
    const snapshot = prepared.getStore();
    if (!snapshot || snapshot.kind !== 'prepared' || requestedUrl !== snapshot.clientId)
      throw new Error('Client metadata was not prepared');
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

  /** The server-owned policy every gym MCP client gets, fresh or stored. */
  async function withGymPolicy(clientId: string, client: SchemaClient<Scope[]>): Promise<SchemaClient<Scope[]>> {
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
  }

  /**
   * A stored client's document now fails a check: every refresh for it gets 400
   * and its climbers will be disconnected by their assistant. Once an hour per
   * client id, error level.
   */
  function reportInvalidKnownClient(clientId: string, failedCheck: GymMcpMetadataCheck) {
    const now = Date.now();
    const lastAt = lastInvalidKnownClientLogAt.get(clientId);
    if (lastAt !== undefined && now - lastAt < INVALID_KNOWN_CLIENT_LOG_INTERVAL_MS) return;
    setBounded(lastInvalidKnownClientLogAt, clientId, now, limits.maxKnownGoodClients);
    logger.error("[GymMcpMetadata] A stored assistant's metadata document no longer passes its checks", {
      clientId,
      failedCheck,
      error: new Error('Stored gym MCP client metadata document failed validation'),
    });
  }

  /**
   * No fresh document for this request. A stored client whose document could
   * not be fetched keeps working from its record (stale if error) for up to
   * seven days after its last good fetch; anything else is refused.
   */
  async function resolveUnverified(
    clientId: string,
    existing: SchemaClient<Scope[]> | null,
    snapshot: GymMcpUnverifiedMetadata,
  ): Promise<SchemaClient<Scope[]>> {
    const stored = existing?.clientDiscoveryId === 'cimd' ? existing : null;
    if (snapshot.reason === 'invalid') {
      if (stored) reportInvalidKnownClient(clientId, snapshot.failedCheck);
      throw new APIError('BAD_REQUEST', {
        error: 'invalid_client',
        error_description: 'The assistant client identity could not be verified.',
      });
    }
    const lastGoodAt = stored?.updatedAt ?? stored?.createdAt;
    if (
      !stored ||
      stored.disabled ||
      !lastGoodAt ||
      Date.now() - new Date(lastGoodAt).getTime() > GYM_MCP_STALE_METADATA_MAX_AGE_MS
    ) {
      recordPartnerBusyRefusal('oauth', 'metadata_unavailable');
      // Rolled back and answered as is: nothing was written for this request.
      throw new PartnerRefusal(unavailableClient(snapshot.retryAfterSeconds));
    }
    return withGymPolicy(clientId, stored);
  }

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
      if (snapshot.kind === 'unverified') return resolveUnverified(clientId, existing, snapshot);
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
      return withGymPolicy(clientId, client);
    },
  };

  /** What a timeout or failed connection counts against: the site, or in `pilot` the exact client id. */
  function refusalKey(clientId: string, site: string): string {
    return configuration?.mode === 'pilot' ? clientId : site;
  }

  function isKnownGood(clientId: string, now: number): boolean {
    const goodUntil = knownGoodClients.get(clientId);
    return goodUntil !== undefined && goodUntil > now;
  }

  /** Milliseconds the key stays refused, or 0. A known-good client id is never refused. */
  function refusedFor(key: string, clientId: string, now: number): number {
    const until = unreachableSites.get(key);
    if (until === undefined) return 0;
    if (until <= now) {
      unreachableSites.delete(key);
      return 0;
    }
    return isKnownGood(clientId, now) ? 0 : until - now;
  }

  /** Counts a timeout or failed connection; the last of `failuresBeforeRefusingSite` in a row refuses the key. */
  function recordUnreachable(key: string, now: number) {
    const previous = unreachableStreaks.get(key);
    const failures = previous && now - previous.lastAt <= limits.unreachableSiteMs ? previous.failures + 1 : 1;
    if (failures < limits.failuresBeforeRefusingSite) {
      setBounded(unreachableStreaks, key, { failures, lastAt: now }, limits.maxUnreachableSites);
      return;
    }
    unreachableStreaks.delete(key);
    setBounded(unreachableSites, key, now + limits.unreachableSiteMs, limits.maxUnreachableSites);
    // One line a minute at most; the next one says how many it left out.
    if (lastSiteRefusalLogAt !== undefined && now - lastSiteRefusalLogAt < SITE_REFUSAL_LOG_INTERVAL_MS) {
      siteRefusalsNotLogged += 1;
      return;
    }
    lastSiteRefusalLogAt = now;
    logger.error('[GymMcpMetadata] Client metadata site refused after repeated timeouts', {
      site: key,
      failures,
      refusedMinutes: limits.unreachableSiteMs / 60_000,
      otherSitesRefused: siteRefusalsNotLogged,
      error: new Error('Gym MCP client metadata site unreachable'),
    });
    siteRefusalsNotLogged = 0;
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
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        return { kind: 'invalid', check: 'status' };
      }
      if (!/^application\/(?:[a-z0-9!#$&^_.+-]+\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
        await response.body?.cancel().catch(() => undefined);
        return { kind: 'invalid', check: 'content_type' };
      }
      let rawDocument: string;
      try {
        rawDocument = await readMetadataBody(response);
      } catch (error) {
        return error instanceof InvalidGymMcpMetadata ? { kind: 'invalid', check: 'size' } : { kind: 'unreachable' };
      }
      let parsed: unknown;
      try {
        parsed = publicClientMetadata(JSON.parse(rawDocument) as unknown);
      } catch {
        return { kind: 'invalid', check: 'json' };
      }
      const validation = validateCimdMetadata(clientId, parsed, {
        metadataProfile: 'mcp-2026-07-28',
        originBoundFields: ['post_logout_redirect_uris'],
      });
      if (!validation.valid) return { kind: 'invalid', check: 'schema' };
      if (
        (validation.metadata.token_endpoint_auth_method ?? 'none') !== 'none' ||
        validation.metadata.jwks ||
        validation.metadata.jwks_uri
      )
        return { kind: 'invalid', check: 'auth_method' };
      // The document as stored, not the validator's stripped copy.
      if (!presentableOnConsentScreen(parsed as Record<string, unknown>))
        return { kind: 'invalid', check: 'consent_screen' };
      if (controller.signal.aborted) return { kind: 'unreachable' };
      return {
        kind: 'document',
        document: JSON.stringify(parsed),
        lifetimeMs: metadataFreshnessMs(response.headers, Date.now()),
      };
    };
    // Never rejects: anything unexpected in checking a document refuses it.
    const networkPreparation = fetchAndCheck().catch((): FetchOutcome => ({ kind: 'invalid', check: 'schema' }));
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

  /** Records what one fetch said about its client id and its site. */
  function rememberOutcome(clientId: string, site: string, outcome: FetchOutcome) {
    const settledAt = Date.now();
    const key = refusalKey(clientId, site);
    if (outcome.kind === 'unreachable') {
      recordUnreachable(key, settledAt);
      return;
    }
    // Any answer at all, even a 404 or a 503, shows the site is reachable.
    if (outcome.kind !== 'busy') unreachableStreaks.delete(key);
    if (outcome.kind === 'document') {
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
  }

  /**
   * Waits for a fetch slot, re-checks the site, then fetches. A known-good
   * client id skips the slot and the global and per-site budgets: there is at
   * most one fetch per client id in flight, and junk on the same site must
   * not crowd out the real client's refresh.
   */
  async function fetchWithSlot(clientId: string, site: string, requester: string | undefined): Promise<FetchOutcome> {
    if (isKnownGood(clientId, Date.now())) {
      fetchStarts.push({ site, requester, timestamp: Date.now() });
      const outcome = await fetchOnce(clientId);
      rememberOutcome(clientId, site, outcome);
      return outcome;
    }
    const releaseSlot = await fetchSlots.acquire();
    if (!releaseSlot) return { kind: 'busy' };
    try {
      const now = Date.now();
      pruneFetchStarts(now);
      // Another fetch may have got the site refused while this one waited.
      if (refusedFor(refusalKey(clientId, site), clientId, now) > 0) return { kind: 'busy' };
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
      rememberOutcome(clientId, site, outcome);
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
        return { kind: 'unverified', clientId, reason: 'invalid', failedCheck: outcome.check };
      case 'unreachable':
      case 'unavailable':
      case 'busy': {
        const refusedMs = refusedFor(refusalKey(clientId, site), clientId, Date.now());
        return {
          kind: 'unverified',
          clientId,
          reason: 'unavailable',
          retryAfterSeconds: Math.max(2, Math.ceil(refusedMs / 1000)),
        };
      }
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

    // A refused site is not fetched. The request still goes on, to be served
    // from the stored client if there is one, or refused inside its permit.
    const refusedMs = refusedFor(refusalKey(clientId, site), clientId, now);
    if (refusedMs > 0) {
      return { kind: 'unverified', clientId, reason: 'unavailable', retryAfterSeconds: Math.ceil(refusedMs / 1000) };
    }
    if (requester !== undefined) {
      pruneFetchStarts(now);
      if ((activeRequesters.get(requester) ?? 0) >= limits.concurrentPerRequester) {
        recordPartnerBusyRefusal('oauth', 'metadata_rate_limited');
        return refused(requesterLimited(2));
      }
      const recent = fetchStarts.filter((entry) => entry.requester === requester);
      if (recent.length >= limits.fetchesPerRequesterPerMinute) {
        recordPartnerBusyRefusal('oauth', 'metadata_rate_limited');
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
    return prepared.run(preparation, work);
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
