import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import { PARTNER_IMAGE_TERMS_VERSION } from '@boardsesh/auth-protocol/partner-oauth';
import { renderPublicApiDocument } from '@boardsesh/public-api';
import { loadPartnerAuthority } from '../../auth/partner/load-authority';
import { readPartnerOAuthMode, type PartnerOAuthMode } from '../../auth/partner/mode';
import { getMediaPublicBaseUrl } from '../../storage/s3';
import { apiLaneGroup, getPartnerLimitIdentity, type PartnerLimitIdentity } from '../../utils/client-ip';
import { logger } from '../../utils/logger';
import { partnerBusyReason, recordPartnerBusyRefusal } from '../../services/partner-busy-refusals';
import { isPartnerClimbImagesEnabled } from '../../services/partner-climb-images-flag';
import { recordPublicApiRequest } from '../../services/public-api-usage';
import { getPostgresErrorCode } from '../../utils/postgres-errors';
import { isApiHost } from '../api-host';
import { partnerPreflightHeaders, partnerResponseCorsHeaders } from '../partner-cors';
import { PartnerRateLimited, partnerRateLimitedHeaders, RateLimitLedger } from '../partner-rate-limits';
import {
  matchClimbImageRequest,
  matchPublicApiPreflight,
  matchPublicApiRoute,
  parseBearerAuthorization,
  presentMe,
  type PublicApiRequestRoute,
} from './http';
import { handleKilterPreview } from './kilter-preview';
import { serveClimbImageRequest, serveClimbImages } from './images';
import { serveLogbookChanges, serveLogbookTick } from './logbook';
import { serveLogbookSession } from './sessions';
import { readWorkoutBody, serveWorkoutRoute, WorkoutBodyError } from './workouts';
import {
  CHALLENGE_INVALID_TOKEN,
  CHALLENGE_NO_TOKEN,
  errorOutcome,
  serverError,
  unauthorized,
  unavailable,
  type ApiOutcome,
} from './outcome';

export type PartnerRuntime = NonNullable<Awaited<ReturnType<typeof loadPartnerAuthority>>>;
type PartnerRuntimeLoader = (mode: PartnerOAuthMode) => Promise<PartnerRuntime | null>;
type PartnerApiPrincipal = Parameters<PartnerRuntime['api']['readClimber']>[0];
/** A `/v1` permit or an app's turn: anything this request must hand back. */
type HeldPlace = NonNullable<ReturnType<PartnerRuntime['appAdmission']['tryEnter']>>;

/** No `/v1` permit came free in time: counted for the busy-refusal alert, then answered 503. */
function admissionRefused(requestId: string): ApiOutcome {
  recordPartnerBusyRefusal('api', 'admission_queue');
  return unavailable(requestId);
}

/** `docs/integrations/integration-platform.md`, "Operations" → "Limits". */
const API_PER_CONNECTION = 120;
const API_PER_APP = 6000;
/**
 * Token lookups that found nothing, per client address (per zone for a
 * Cloudflare Worker, `getPartnerLimitIdentity`). Charged, and refused with 429,
 * only after a lookup has failed: never before one. Many partners share one
 * address (carrier and cloud NAT, and every Worker that sends no zone), so a
 * check before the lookup would let one sender of junk lock every neighbour's
 * valid token out. The database work junk can cause is bounded by the `/v1`
 * admission lanes instead, which route on how many requests an address has in
 * flight, never on how many failed. One address refreshing every climber's
 * hourly token at this rate serves 36,000 climbers, the sizing of the token
 * endpoint's refresh bound.
 *
 * There is deliberately no ceiling across Worker zones, unlike the OAuth routes:
 * this count is charged after the lookup, so it saves no database work, and a
 * shared ceiling would only let one junk Worker turn every other Worker
 * partner's expired-token 401s into 429s. A Worker that forges new zone names
 * dodges its own 600; the lanes still hold every Worker zone together to its
 * share of the database.
 */
const INVALID_TOKENS_PER_IP = 600;

/**
 * Reads whose cost the caller can grow: workout results, session workouts and
 * logbook pages. Each waits for its app's turn (`appAdmission`), so one app,
 * from however many addresses, never holds both `/v1` permits with them.
 */
const APP_TURN_ROUTES: ReadonlySet<PublicApiRequestRoute['kind']> = new Set([
  'workouts-list',
  'workout-get',
  'logbook-session',
  'logbook-changes',
  'logbook-images',
]);

const HOLD_RETRY_AFTER_SECONDS = 60;
const RUNTIME_UNAVAILABLE_RETRY_AFTER_SECONDS = '2';
/** The document changes only with a deploy. */
const OPENAPI_CACHE_CONTROL = 'public, max-age=300';

function requestHasBody(req: IncomingMessage): boolean {
  const declaredLength = Number(req.headers['content-length'] ?? 0);
  return req.headers['transfer-encoding'] !== undefined || (Number.isFinite(declaredLength) && declaredLength > 0);
}

export interface PublicApiHandlerOptions {
  mode?: PartnerOAuthMode;
  loadRuntime?: PartnerRuntimeLoader;
  /** Where uploaded avatars are served from. Read per request, like the `/static` redirect. */
  mediaBaseUrl?: () => string | null;
  /** The `partner-climb-images` server flag. Off, both image routes answer 404. */
  climbImagesEnabled?: () => Promise<boolean>;
  /** The developer terms an app must have accepted for images. Injected so tests can pass a version. */
  partnerImageTermsVersion?: string | null;
  /** The clock image URLs are minted and expired by. */
  now?: () => Date;
}

export type PublicApiHandler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;

/**
 * Serves the public `/v1` API on the API host: `GET /v1/me`,
 * `DELETE /v1/connection`, `GET /v1/logbook/changes`,
 * `GET /v1/logbook/ticks/{id}` and the OpenAPI document. Shares
 * `PARTNER_OAUTH_MODE` with the OAuth routes, read once here from the
 * environment. With `off` the returned handler only ever answers `false`, and
 * nothing has loaded Better Auth or opened a pool. Answers `false` for anything
 * else, so the API host's 404 stands.
 */
export function createPublicApiHandler({
  mode = readPartnerOAuthMode(),
  loadRuntime = loadPartnerAuthority,
  mediaBaseUrl = getMediaPublicBaseUrl,
  climbImagesEnabled = () => isPartnerClimbImagesEnabled(),
  partnerImageTermsVersion = PARTNER_IMAGE_TERMS_VERSION,
  now = () => new Date(),
}: PublicApiHandlerOptions = {}): PublicApiHandler {
  if (mode === 'off') {
    return async () => false;
  }

  let openApiDocument: string | undefined;

  async function loadRuntimeForRequest(): Promise<PartnerRuntime | null> {
    try {
      return await loadRuntime(mode);
    } catch (error) {
      logger.error('Partner API could not start', { errorName: error instanceof Error ? error.name : 'unknown' });
      return null;
    }
  }

  async function serveForPrincipal(
    req: IncomingMessage,
    route: PublicApiRequestRoute,
    runtime: PartnerRuntime,
    principal: PartnerApiPrincipal,
    requestId: string,
    releaseApiPermit: () => void,
    requestBody?: unknown,
  ): Promise<ApiOutcome> {
    switch (route.kind) {
      case 'workouts-create':
      case 'workouts-list':
      case 'workout-get':
      case 'workout-cancel':
        return serveWorkoutRoute(runtime, principal, route, req, requestId, requestBody);
      case 'me': {
        const climber = await runtime.api.readClimber(principal);
        if (!climber) {
          return unauthorized(requestId, CHALLENGE_INVALID_TOKEN, 'climber_gone');
        }
        return { status: 200, body: presentMe(climber, mediaBaseUrl()) };
      }
      case 'connection': {
        const outcome = await runtime.api.disconnect(principal);
        if (outcome === 'token_invalid') {
          return unauthorized(requestId, CHALLENGE_INVALID_TOKEN, 'changed_under_lock');
        }
        return { status: 204 };
      }
      case 'logbook-changes':
        return serveLogbookChanges({ logbook: runtime.logbook, principal, requestId, releaseApiPermit }, req.url ?? '');
      case 'logbook-tick':
        return serveLogbookTick({ logbook: runtime.logbook, principal, requestId, releaseApiPermit }, route.tickId);
      case 'logbook-session':
        return serveLogbookSession(runtime, principal, route.sessionId, requestId);
      case 'logbook-images':
        return serveClimbImages(
          { runtime, principal, requestId, requiredTermsVersion: partnerImageTermsVersion, now: now() },
          req.url ?? '',
        );
      case 'openapi':
        throw new Error('The OpenAPI document is served without a token.');
    }
  }

  /**
   * The order matters for who can spend what. The lookup runs inside the
   * two-permit `/v1` lanes, which bound what junk can cost the database. One
   * address group holds at most 8 places in the shared lane; its further
   * requests wait in the one-permit overflow lane, and a burst of 16 valid
   * requests from one address is still served, only slower. When a lane's
   * queue is full, the group holding the most places gives one up to a group
   * holding fewer, so a few flooding addresses cannot fill it between them
   * either (`auth/partner/admission.ts`).
   * A failed lookup charges its address, and only a failed lookup can be
   * refused for that count. An app's and a connection's budgets are charged
   * only once a token for them has passed, so a caller without one cannot
   * spend either. Snapshot work hands the permit back before it starts and
   * runs on its own pool, so a build never holds a `/v1` connection.
   * Once the app is known, its heavy reads take turns (`APP_TURN_ROUTES`):
   * an app's second heavy read waits for the first without holding a permit,
   * so many addresses of one app still leave the other permit to other apps.
   */
  async function serveRequest(
    req: IncomingMessage,
    route: PublicApiRequestRoute,
    runtime: PartnerRuntime,
    identity: PartnerLimitIdentity,
    ledger: RateLimitLedger,
    requestId: string,
    authenticated: (clientId: string) => void,
  ): Promise<ApiOutcome> {
    const bearer = parseBearerAuthorization(req.headers.authorization);
    if (bearer.problem !== undefined) {
      const challenge = bearer.problem === 'missing' ? CHALLENGE_NO_TOKEN : CHALLENGE_INVALID_TOKEN;
      return unauthorized(requestId, challenge, bearer.problem);
    }

    const acquireApiPermit = () => runtime.admission.acquire('api', apiLaneGroup(identity.key), identity.sharedEgress);
    let permit: HeldPlace | null = await acquireApiPermit();
    if (!permit) {
      return admissionRefused(requestId);
    }
    let appTurn: HeldPlace | null = null;
    try {
      const result = await runtime.api.authenticate(bearer.token);
      if (!result.principal) {
        // Counts this failure and refuses with 429 once the address is past its limit.
        await ledger.consume(identity.key, 'api-invalid-token-ip', INVALID_TOKENS_PER_IP);
        return unauthorized(requestId, CHALLENGE_INVALID_TOKEN, result.refusal);
      }
      const { principal } = result;
      authenticated(principal.clientId);
      await ledger.consume(`${principal.clientId}:${principal.userId}`, 'api-connection', API_PER_CONNECTION);
      await ledger.consume(principal.clientId, 'api-app', API_PER_APP);
      let requestBody: unknown;
      if (route.kind === 'workouts-create') {
        if (!principal.scopes.includes('workouts:write')) {
          return errorOutcome(403, 'insufficient_scope', 'This call needs workouts:write.', requestId, {
            headers: { 'www-authenticate': 'Bearer error="insufficient_scope", scope="workouts:write"' },
          });
        }
        // Only authenticated writers may reserve the body pool. Slow bodies
        // hold no database admission permit; the write revalidates the bearer.
        permit.release();
        permit = null;
        requestBody = await readWorkoutBody(req, {
          address: identity.key,
          clientId: principal.clientId,
          connectionId: principal.connectionId,
        });
      }
      if (APP_TURN_ROUTES.has(route.kind)) {
        appTurn = runtime.appAdmission.tryEnter(principal.clientId, principal.connectionId);
        if (!appTurn) {
          // Waits without a permit, so the app's own reads never hold both.
          permit?.release();
          permit = null;
          appTurn = await runtime.appAdmission.enter(principal.clientId, principal.connectionId);
          if (!appTurn) {
            // The app's own share, not Boardsesh being busy: warn-only in the busy alert.
            recordPartnerBusyRefusal('api', 'app_share');
            return unavailable(requestId, { refusal: 'app_reads_queued' });
          }
        }
      }
      permit ??= await acquireApiPermit();
      if (!permit) {
        return admissionRefused(requestId);
      }
      // Connected apps' "last used": a write at most once an hour per connection.
      await runtime.api.recordUse(principal);
      // Snapshot work hands both back before it runs on its own pool.
      const releaseApiPermit = () => {
        permit?.release();
        appTurn?.release();
      };
      return await serveForPrincipal(req, route, runtime, principal, requestId, releaseApiPermit, requestBody);
    } catch (error) {
      if (error instanceof PartnerRateLimited || error instanceof WorkoutBodyError) {
        throw error;
      }
      if (runtime.api.isDatabaseBusy(error)) {
        recordPartnerBusyRefusal('api', partnerBusyReason(getPostgresErrorCode(error)) ?? 'lock_timeout');
        return unavailable(requestId);
      }
      // Name and database code only: a Drizzle error's text carries the token hash.
      logger.error('Partner API request failed', {
        requestId,
        route: route.kind,
        errorName: error instanceof Error ? error.name : 'unknown',
        postgresCode: getPostgresErrorCode(error),
      });
      return serverError(requestId);
    } finally {
      permit?.release();
      appTurn?.release();
    }
  }

  async function writeOutcome(
    req: IncomingMessage,
    res: ServerResponse,
    outcome: ApiOutcome,
    context: {
      runtime: PartnerRuntime | null;
      clientId: string | undefined;
      requestId: string;
      rateLimitHeaders: Record<string, string>;
    },
  ): Promise<void> {
    const { runtime, clientId, requestId, rateLimitHeaders } = context;
    const headers: Record<string, string> = {
      'cache-control': 'no-store',
      'boardsesh-request-id': requestId,
      'x-content-type-options': 'nosniff',
      // A 429 already names the limit it hit.
      ...(outcome.headers?.['ratelimit-limit'] ? {} : rateLimitHeaders),
      ...outcome.headers,
    };
    if (runtime) {
      Object.assign(
        headers,
        await partnerResponseCorsHeaders({
          policy: 'credential-free',
          origin: req.headers.origin,
          webOrigin: runtime.configuration.webOrigin,
          directory: runtime.registeredOrigins,
          status: outcome.status,
          clientId,
        }),
      );
    }
    // Only workout creation consumes a body. A complete HTTP message can still
    // have an unread stream, so retain the socket only after it was consumed.
    if (requestHasBody(req) && !req.readableEnded) {
      headers.connection = 'close';
    }
    if (outcome.body === undefined) {
      res.writeHead(outcome.status, headers);
      res.end();
      return;
    }
    headers['content-type'] = 'application/json; charset=utf-8';
    res.writeHead(outcome.status, headers);
    res.end(JSON.stringify(outcome.body));
  }

  async function serveRoute(req: IncomingMessage, res: ServerResponse, route: PublicApiRequestRoute): Promise<void> {
    const startedAt = performance.now();
    const requestId = `req_${randomBytes(12).toString('base64url')}`;
    const ledger = new RateLimitLedger();
    const identity = getPartnerLimitIdentity(req);
    let runtime: PartnerRuntime | null = null;
    let clientId: string | undefined;

    let outcome: ApiOutcome;
    try {
      runtime = await loadRuntimeForRequest();
      outcome = runtime
        ? await serveRequest(req, route, runtime, identity, ledger, requestId, (authenticatedClientId) => {
            clientId = authenticatedClientId;
          })
        : unavailable(requestId);
    } catch (error) {
      if (error instanceof WorkoutBodyError) {
        outcome =
          error.status === 503
            ? unavailable(requestId)
            : errorOutcome(
                error.status,
                error.status === 413 ? 'payload_too_large' : 'invalid_request',
                error.message,
                requestId,
              );
      } else if (error instanceof PartnerRateLimited) {
        outcome = errorOutcome(429, 'rate_limited', 'Too many requests. Wait for Retry-After.', requestId, {
          headers: partnerRateLimitedHeaders(error),
        });
      } else {
        logger.error('Partner API request failed', {
          requestId,
          route: route.kind,
          errorName: error instanceof Error ? error.name : 'unknown',
        });
        outcome = serverError(requestId);
      }
    }

    await writeOutcome(req, res, outcome, { runtime, clientId, requestId, rateLimitHeaders: ledger.headers() });
    recordPublicApiRequest(clientId, 'api', outcome.status, performance.now() - startedAt);
    logger.info('Partner API request', {
      requestId,
      clientId,
      route: route.kind,
      status: outcome.status,
      ...(outcome.refusal ? { refusal: outcome.refusal } : {}),
    });
  }

  /**
   * The published contract, the committed `openapi.json` byte for byte. Public
   * and credential-free, so any origin may read it; it needs no runtime and
   * touches no database.
   */
  function serveOpenApiDocument(req: IncomingMessage, res: ServerResponse): void {
    openApiDocument ??= renderPublicApiDocument();
    const headers: Record<string, string> = {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': OPENAPI_CACHE_CONTROL,
      'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff',
    };
    if (requestHasBody(req)) {
      headers.connection = 'close';
    }
    res.writeHead(200, headers);
    res.end(openApiDocument);
  }

  async function servePreflight(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const runtime = await loadRuntimeForRequest();
    if (!runtime) {
      res.writeHead(503, { 'Cache-Control': 'no-store', 'Retry-After': RUNTIME_UNAVAILABLE_RETRY_AFTER_SECONDS });
      res.end();
      return;
    }
    const headers = await partnerPreflightHeaders({
      policy: 'credential-free',
      origin: req.headers.origin,
      webOrigin: runtime.configuration.webOrigin,
      directory: runtime.registeredOrigins,
    });
    res.writeHead(204, { 'Cache-Control': 'no-store', ...headers });
    res.end();
  }

  return async function handlePublicApi(req, res): Promise<boolean> {
    if (!isApiHost(req.headers.host)) {
      return false;
    }
    if (await handleKilterPreview(req, res, { mode, loadRuntimeForRequest, climbImagesEnabled })) {
      return true;
    }
    // Image URLs carry no bearer: they have their own checks, limits and caching.
    const imageRequest = matchClimbImageRequest(req.method, req.url);
    if (imageRequest) {
      await serveClimbImageRequest(req, res, imageRequest, {
        mode,
        loadRuntime: () => loadRuntime(mode),
        climbImagesEnabled,
        requiredTermsVersion: partnerImageTermsVersion,
        now,
      });
      return true;
    }
    const route = matchPublicApiRoute(req.method, req.url);
    const preflight = route ? undefined : matchPublicApiPreflight(req.method, req.url);
    if (!route && !preflight) {
      return false;
    }

    if ((route ?? preflight)?.kind === 'logbook-images' && !(await climbImagesEnabled())) {
      // Off, the route does not exist yet: the same 404 for the preflight too.
      const requestId = `req_${randomBytes(12).toString('base64url')}`;
      const absent = errorOutcome(404, 'not_found', 'No such route.', requestId, { refusal: 'images_off' });
      await writeOutcome(req, res, absent, { runtime: null, clientId: undefined, requestId, rateLimitHeaders: {} });
      return true;
    }

    if (mode === 'hold') {
      const requestId = `req_${randomBytes(12).toString('base64url')}`;
      const held = unavailable(requestId, {
        retryAfterSeconds: HOLD_RETRY_AFTER_SECONDS,
        message: 'The API is paused. Try again shortly.',
      });
      await writeOutcome(req, res, held, { runtime: null, clientId: undefined, requestId, rateLimitHeaders: {} });
      return true;
    }

    if (route?.kind === 'openapi') {
      serveOpenApiDocument(req, res);
    } else if (route) {
      await serveRoute(req, res, route);
    } else {
      await servePreflight(req, res);
    }
    return true;
  };
}
