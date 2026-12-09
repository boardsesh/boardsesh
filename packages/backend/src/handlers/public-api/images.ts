import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import { eq } from 'drizzle-orm';
import { PARTNER_RENDER_VERSION } from '@boardsesh/board-render/partner-version';
import { oauthAppPolicy, oauthClient } from '@boardsesh/db/schema/auth';
import {
  CLIMB_IMAGE_MAX_TICKS,
  CLIMB_IMAGE_TICK_ID_MAX_LENGTH,
  ClimbImagesQuerySchema,
  ClimbImagesResponseSchema,
  type ClimbImageFormat,
  type ClimbImagesResponse,
} from '@boardsesh/public-api';
import type { PartnerOAuthMode } from '../../auth/partner/mode';
import type { Database } from '../../db/client';
import {
  PARTNER_RENDER_RETRY_AFTER_SECONDS,
  PartnerRenderQueueSaturatedError,
  buildPartnerRenderRequest,
  isPartnerImageInFlight,
  partnerImageDeliveredTheme,
  partnerImageSize,
  peekPartnerImage,
  renderPartnerImage,
  type PartnerRenderRequest,
} from '../../services/partner-render';
import { partnerBusyReason, recordPartnerBusyRefusal } from '../../services/partner-busy-refusals';
import { loadRenderableClimb, resolveTickImages } from '../../services/public-api/tick-images';
import { apiLaneGroup, getPartnerLimitIdentity } from '../../utils/client-ip';
import { logger } from '../../utils/logger';
import { getPostgresErrorCode } from '../../utils/postgres-errors';
import {
  PartnerRateLimited,
  RateLimitLedger,
  consumePerAddress,
  partnerRateLimitedHeaders,
} from '../partner-rate-limits';
import { apiErrorBody, type ClimbImageRequest, type PublicApiErrorCode } from './http';
import {
  climbImageExpiresAt,
  climbImageLastValidDay,
  isClimbImageExpired,
  openClimbImageToken,
  sealClimbImageToken,
  type ClimbImageClaims,
} from './image-token';
import { LOGBOOK_READ_SCOPE, insufficientScope } from './logbook';
import { errorOutcome, type ApiOutcome } from './outcome';
import type { PartnerRuntime } from './router';

/**
 * Climb images for partner apps (docs/integrations/partner-api.md, "Climb
 * images"): two routes, both off until the `partner-climb-images` server flag
 * is on, and both closed to an app until it has accepted the developer terms
 * that cover images (`PARTNER_IMAGE_TERMS_VERSION`).
 *
 * `GET /v1/logbook/images` runs behind the bearer like every `/v1` read. It
 * answers, per tick, a URL on the API host whose token (`image-token.ts`) names
 * the climb, the board, the look, the app and the last day it works. It draws
 * nothing: the sizes it reports are worked out from the render config.
 *
 * `GET|HEAD /v1/images/{token}.{ext}` takes no bearer, so an app can put the URL
 * in an `<img>`, and its 200 may be cached by anyone, our edge included, until
 * the URL expires. Every request that reaches us re-checks what may have changed
 * since the URL was minted: the app (still there, not suspended, terms still
 * met) and the climb (still drawable, through `loadRenderableClimb`, which also
 * reads the holds and card words the token does not carry). The edge keeps a
 * copy at most a day, so a climb withdrawn or an app suspended stops being
 * served within a day.
 *
 * Limits, beside the `/v1` ones the mint route counts against:
 *   - 600 image requests a minute per client address (an IPv6 /64, a Worker
 *     zone with the shared ceiling), counted before the token is opened;
 *   - 60 renders a minute per app, counted only when the image is not already
 *     in the partner cache. A cache hit is free.
 */

type PartnerApiPrincipal = Parameters<PartnerRuntime['api']['readClimber']>[0];

/** `docs/integrations/integration-platform.md`, "Operations" → "Limits". */
export const CLIMB_IMAGE_REQUESTS_PER_ADDRESS = 600;
export const CLIMB_IMAGE_RENDERS_PER_APP = 60;
/** The longest any cache may keep an image, however far away its expiry is. */
const CLIMB_IMAGE_MAX_CACHE_SECONDS = 86_400;
const PREFLIGHT_MAX_AGE_SECONDS = 600;
const HOLD_RETRY_AFTER_SECONDS = 60;
const RUNTIME_UNAVAILABLE_RETRY_AFTER_SECONDS = 2;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const CONTENT_TYPES: Readonly<Record<ClimbImageFormat, 'image/webp' | 'image/png' | 'image/jpeg'>> = {
  webp: 'image/webp',
  png: 'image/png',
  jpeg: 'image/jpeg',
};

/**
 * Whether the terms an app accepted cover climb images. Both are ISO dates
 * (`YYYY-MM-DD`), so a later version covers an earlier one. Nothing covers a
 * `null` requirement: until the owner approves the text, no app passes.
 */
export function acceptedTermsCoverImages(accepted: string | null, required: string | null): boolean {
  if (required === null || accepted === null) {
    return false;
  }
  if (!ISO_DAY.test(accepted) || !ISO_DAY.test(required)) {
    return false;
  }
  return accepted >= required;
}

type ImageApp = { disabled: boolean | null; suspendedAt: Date | null; termsVersion: string | null };

async function readImageApp(database: Database, clientId: string): Promise<ImageApp | null> {
  const [app] = await database
    .select({
      disabled: oauthClient.disabled,
      suspendedAt: oauthAppPolicy.suspendedAt,
      termsVersion: oauthAppPolicy.termsVersion,
    })
    .from(oauthClient)
    .innerJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, oauthClient.clientId))
    .where(eq(oauthClient.clientId, clientId))
    .limit(1);
  return app ?? null;
}

/** An app images may be served to: registered, not suspended, terms met. A deleted app has no row. */
function mayServeImages(app: ImageApp | null, requiredTermsVersion: string | null): boolean {
  return (
    app !== null &&
    app.disabled !== true &&
    app.suspendedAt === null &&
    acceptedTermsCoverImages(app.termsVersion, requiredTermsVersion)
  );
}

function termsRequired(requestId: string): ApiOutcome {
  return errorOutcome(
    403,
    'terms_required',
    'This app has not accepted the developer terms that cover climb images. Accept them in the developer console.',
    requestId,
    { refusal: 'terms_required' },
  );
}

function invalidImagesRequest(requestId: string, field: string, message: string): ApiOutcome {
  return errorOutcome(400, 'invalid_request', message, requestId, { field, refusal: 'invalid_request' });
}

/** `2026-12-09T00:00:00Z`: the contract's timestamps carry no milliseconds. */
function utcSeconds(instant: Date): string {
  return `${instant.toISOString().slice(0, 19)}Z`;
}

/** The origin image URLs live on: the API host the issuer is served from. */
function imageOrigin(runtime: PartnerRuntime): string {
  return new URL(runtime.configuration.issuer).origin;
}

/** The distinct tick ids asked for, in the order first asked, or why the list is refused. */
function parseTickIds(raw: string): { tickIds: string[] } | { problem: string } {
  const listMessage = `tickIds must be 1 to ${CLIMB_IMAGE_MAX_TICKS} comma-separated tick ids.`;
  const asked = raw.split(',');
  if (asked.some((tickId) => tickId.length === 0)) {
    return { problem: listMessage };
  }
  if (asked.some((tickId) => tickId.length > CLIMB_IMAGE_TICK_ID_MAX_LENGTH)) {
    return { problem: `A tick id is at most ${CLIMB_IMAGE_TICK_ID_MAX_LENGTH} characters.` };
  }
  const tickIds = [...new Set(asked)];
  return tickIds.length > CLIMB_IMAGE_MAX_TICKS ? { problem: listMessage } : { tickIds };
}

export interface ClimbImagesRouteContext {
  runtime: PartnerRuntime;
  principal: PartnerApiPrincipal;
  requestId: string;
  /** `PARTNER_IMAGE_TERMS_VERSION`, injected so tests can pass a version. */
  requiredTermsVersion: string | null;
  now: Date;
}

/** `GET /v1/logbook/images`. The router has checked the token, charged the limits and holds the app's turn. */
export async function serveClimbImages(context: ClimbImagesRouteContext, requestTarget: string): Promise<ApiOutcome> {
  const { runtime, principal, requestId, requiredTermsVersion, now } = context;
  if (!principal.scopes.includes(LOGBOOK_READ_SCOPE)) {
    return insufficientScope(requestId);
  }

  const searchParams = new URL(requestTarget, 'https://api.boardsesh.invalid').searchParams;
  const query = ClimbImagesQuerySchema.safeParse({
    tickIds: searchParams.get('tickIds') ?? undefined,
    preset: searchParams.get('preset') ?? undefined,
    format: searchParams.get('format') ?? undefined,
    theme: searchParams.get('theme') ?? undefined,
  });
  if (!query.success) {
    const field = String(query.error.issues[0]?.path[0] ?? 'tickIds');
    const messages: Record<string, string> = {
      preset: 'preset must be thumbnail, board or card.',
      format: 'format must be webp, png or jpeg.',
      theme: 'theme must be light or dark.',
    };
    return invalidImagesRequest(
      requestId,
      field,
      messages[field] ?? `tickIds must be 1 to ${CLIMB_IMAGE_MAX_TICKS} comma-separated tick ids.`,
    );
  }
  const { preset, format, theme } = query.data;
  const parsedIds = parseTickIds(query.data.tickIds);
  if ('problem' in parsedIds) {
    return invalidImagesRequest(requestId, 'tickIds', parsedIds.problem);
  }

  const app = await readImageApp(runtime.logbook.feed, principal.clientId);
  if (!acceptedTermsCoverImages(app?.termsVersion ?? null, requiredTermsVersion)) {
    return termsRequired(requestId);
  }

  const resolutions = await resolveTickImages(principal.userId, parsedIds.tickIds, preset, {
    database: runtime.logbook.feed,
  });
  const lastValidDay = climbImageLastValidDay(now);
  const expiresAt = utcSeconds(climbImageExpiresAt(lastValidDay));
  const deliveredTheme = partnerImageDeliveredTheme(preset, theme);
  const origin = imageOrigin(runtime);

  const images = resolutions.map((resolution): ClimbImagesResponse['images'][number] => {
    if ('unavailable' in resolution) {
      return { tickId: resolution.tickId, url: null, unavailable: resolution.unavailable };
    }
    const { inputs } = resolution;
    const request = buildPartnerRenderRequest(inputs, { preset, format, theme });
    let size: { width: number; height: number };
    try {
      size = partnerImageSize(request);
    } catch (error) {
      // The board was resolved as drawable but its config will not render.
      logger.error('Partner climb image has no size', {
        requestId,
        boardName: inputs.climb.boardName,
        layoutId: inputs.climb.layoutId,
        sizeId: inputs.climb.sizeId,
        errorName: error instanceof Error ? error.name : 'unknown',
      });
      return { tickId: resolution.tickId, url: null, unavailable: 'not_renderable' };
    }
    const claims: ClimbImageClaims = {
      climbUuid: inputs.climbUuid,
      boardName: inputs.climb.boardName,
      layoutId: inputs.climb.layoutId,
      sizeId: inputs.climb.sizeId,
      setIds: inputs.climb.setIds,
      mirrored: inputs.climb.mirrored,
      preset,
      format,
      theme: deliveredTheme,
      angle: request.preset === 'card' ? request.card.angle : null,
      renderVersion: PARTNER_RENDER_VERSION,
      clientId: principal.clientId,
      lastValidDay,
    };
    let token: string;
    try {
      token = sealClimbImageToken(claims, runtime.configuration.secrets);
    } catch (error) {
      // A row the token cannot carry (an angle outside -90..90, say). One bad
      // tick must not fail the other 49, on this call and every retry.
      logger.error('Partner climb image could not be sealed', {
        requestId,
        boardName: inputs.climb.boardName,
        layoutId: inputs.climb.layoutId,
        sizeId: inputs.climb.sizeId,
        preset,
        errorName: error instanceof Error ? error.name : 'unknown',
      });
      return { tickId: resolution.tickId, url: null, unavailable: 'not_renderable' };
    }
    return {
      tickId: resolution.tickId,
      url: `${origin}/v1/images/${token}.${format}`,
      width: size.width,
      height: size.height,
      contentType: CONTENT_TYPES[format],
      theme: deliveredTheme,
      expiresAt,
    };
  });

  return { status: 200, body: ClimbImagesResponseSchema.parse({ images }) };
}

export interface ClimbImageBytesOptions {
  mode: PartnerOAuthMode;
  loadRuntime: () => Promise<PartnerRuntime | null>;
  climbImagesEnabled: () => Promise<boolean>;
  requiredTermsVersion: string | null;
  now: () => Date;
}

type ImageOutcome =
  | { kind: 'error'; status: number; error: PublicApiErrorCode; message: string; headers?: Record<string, string> }
  | { kind: 'image'; bytes: Uint8Array; contentType: string; maxAgeSeconds: number; cache: string };

function imageError(
  status: number,
  error: PublicApiErrorCode,
  message: string,
  headers?: Record<string, string>,
): ImageOutcome {
  return { kind: 'error', status, error, message, ...(headers ? { headers } : {}) };
}

const NOT_FOUND = imageError(404, 'not_found', 'No such image.');
const URL_EXPIRED = imageError(
  410,
  'url_expired',
  'This image URL has expired. Ask GET /v1/logbook/images for a new one.',
);

/** Headers every answer from the image URL carries: anyone may read it, and it is only ever an image or JSON. */
function imageBaseHeaders(requestId: string): Record<string, string> {
  return {
    'boardsesh-request-id': requestId,
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'Boardsesh-Request-Id',
    'cross-origin-resource-policy': 'cross-origin',
    'x-content-type-options': 'nosniff',
  };
}

function writeImageOutcome(req: IncomingMessage, res: ServerResponse, outcome: ImageOutcome, requestId: string): void {
  const sendsBody = req.method !== 'HEAD';
  if (outcome.kind === 'image') {
    const maxAge = Math.max(0, outcome.maxAgeSeconds);
    res.writeHead(200, {
      ...imageBaseHeaders(requestId),
      'content-type': outcome.contentType,
      'content-length': String(outcome.bytes.length),
      // Never `immutable`: the same URL may answer 404 tomorrow, once the climb is withdrawn.
      'cache-control': `public, max-age=${maxAge}, s-maxage=${maxAge}`,
    });
    res.end(sendsBody ? outcome.bytes : undefined);
    return;
  }
  const body = JSON.stringify(apiErrorBody(outcome.error, outcome.message, requestId));
  res.writeHead(outcome.status, {
    ...imageBaseHeaders(requestId),
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
    ...outcome.headers,
  });
  res.end(sendsBody ? body : undefined);
}

/**
 * `GET|HEAD|OPTIONS /v1/images/{token}.{ext}`. Writes the whole answer. The
 * checks run cheapest first, and nothing touches the database before the token
 * has opened.
 */
export async function serveClimbImageRequest(
  req: IncomingMessage,
  res: ServerResponse,
  request: ClimbImageRequest,
  options: ClimbImageBytesOptions,
): Promise<void> {
  const startedAt = performance.now();
  const requestId = `req_${randomBytes(12).toString('base64url')}`;
  let clientId: string | undefined;
  let refusal: string | undefined;

  if (!(await options.climbImagesEnabled())) {
    writeImageOutcome(req, res, NOT_FOUND, requestId);
    return;
  }
  if (request.method === 'OPTIONS') {
    res.writeHead(204, {
      ...imageBaseHeaders(requestId),
      'access-control-allow-methods': 'GET, HEAD',
      'access-control-max-age': String(PREFLIGHT_MAX_AGE_SECONDS),
      'cache-control': 'no-store',
    });
    res.end();
    return;
  }

  let outcome: ImageOutcome;
  try {
    outcome = await resolveImage();
  } catch (error) {
    if (error instanceof PartnerRateLimited) {
      refusal = 'rate_limited';
      outcome = imageError(
        429,
        'rate_limited',
        'Too many image requests. Wait for Retry-After.',
        partnerRateLimitedHeaders(error),
      );
    } else {
      logger.error('Partner climb image failed', {
        requestId,
        clientId,
        errorName: error instanceof Error ? error.name : 'unknown',
        postgresCode: getPostgresErrorCode(error),
      });
      outcome = imageError(500, 'server_error', 'Something went wrong on our side. Retry with backoff.');
    }
  }
  writeImageOutcome(req, res, outcome, requestId);
  logger.info('Partner climb image', {
    requestId,
    clientId,
    status: outcome.kind === 'image' ? 200 : outcome.status,
    ...(outcome.kind === 'image' ? { cache: outcome.cache } : {}),
    ...(refusal ? { refusal } : {}),
    durationMs: Math.round(performance.now() - startedAt),
  });

  async function resolveImage(): Promise<ImageOutcome> {
    if (options.mode === 'hold') {
      refusal = 'hold';
      return imageError(503, 'server_error', 'The API is paused. Try again shortly.', {
        'retry-after': String(HOLD_RETRY_AFTER_SECONDS),
      });
    }
    // The URL is exactly what we minted: a query string would only make another
    // cache entry for the same image.
    if (request.hasQuery) {
      refusal = 'query_string';
      return NOT_FOUND;
    }

    const identity = getPartnerLimitIdentity(req);
    const ledger = new RateLimitLedger();
    await consumePerAddress(ledger, identity, 'image-request-ip', CLIMB_IMAGE_REQUESTS_PER_ADDRESS);

    const runtime = await loadRuntime();
    if (!runtime) {
      refusal = 'runtime_unavailable';
      return imageError(503, 'server_error', 'The server is busy. Try again shortly.', {
        'retry-after': String(RUNTIME_UNAVAILABLE_RETRY_AFTER_SECONDS),
      });
    }
    const opened = openClimbImageToken(request.token, runtime.configuration.secrets);
    if (opened.status === 'retired') {
      refusal = 'secret_retired';
      return URL_EXPIRED;
    }
    if (opened.status === 'invalid') {
      refusal = 'invalid_token';
      return NOT_FOUND;
    }
    const { claims } = opened;
    if (request.ext !== claims.format) {
      refusal = 'wrong_extension';
      return NOT_FOUND;
    }
    const now = options.now();
    if (isClimbImageExpired(claims, now)) {
      refusal = 'expired';
      return URL_EXPIRED;
    }
    clientId = claims.clientId;

    const permit = await runtime.admission.acquire('api', apiLaneGroup(identity.key), identity.sharedEgress);
    if (!permit) {
      recordPartnerBusyRefusal('api', 'admission_queue');
      refusal = 'admission_queue';
      return imageError(503, 'server_error', 'The server is busy. Try again shortly.', {
        'retry-after': String(RUNTIME_UNAVAILABLE_RETRY_AFTER_SECONDS),
      });
    }
    let renderRequest: PartnerRenderRequest | null;
    try {
      renderRequest = await recheck(runtime, claims);
    } catch (error) {
      if (!runtime.api.isDatabaseBusy(error)) {
        throw error;
      }
      recordPartnerBusyRefusal('api', partnerBusyReason(getPostgresErrorCode(error)) ?? 'lock_timeout');
      refusal = 'database_busy';
      return imageError(503, 'server_error', 'The server is busy. Try again shortly.', {
        'retry-after': String(RUNTIME_UNAVAILABLE_RETRY_AFTER_SECONDS),
      });
    } finally {
      permit.release();
    }
    if (!renderRequest) {
      refusal = 'withdrawn';
      return NOT_FOUND;
    }

    const maxAgeSeconds = Math.min(
      CLIMB_IMAGE_MAX_CACHE_SECONDS,
      Math.floor((climbImageExpiresAt(claims.lastValidDay).getTime() - now.getTime()) / 1000),
    );
    const cached = peekPartnerImage(renderRequest);
    if (cached) {
      return { kind: 'image', bytes: cached.bytes, contentType: cached.contentType, maxAgeSeconds, cache: 'hit' };
    }
    // Joining a render already under way draws nothing new, so like a hit it
    // is free. When one is under way, the check below and the join inside
    // `renderPartnerImage` run in one synchronous step, so it cannot finish
    // in between.
    if (!isPartnerImageInFlight(renderRequest)) {
      await ledger.consume(claims.clientId, 'image-render-app', CLIMB_IMAGE_RENDERS_PER_APP);
    }
    try {
      const { image, cache } = await renderPartnerImage(renderRequest);
      return { kind: 'image', bytes: image.bytes, contentType: image.contentType, maxAgeSeconds, cache };
    } catch (error) {
      if (!(error instanceof PartnerRenderQueueSaturatedError)) {
        throw error;
      }
      refusal = 'render_queue';
      return imageError(503, 'server_error', 'Images are busy. Try again after Retry-After.', {
        'retry-after': String(PARTNER_RENDER_RETRY_AFTER_SECONDS),
      });
    }
  }

  async function loadRuntime(): Promise<PartnerRuntime | null> {
    try {
      return await options.loadRuntime();
    } catch (error) {
      logger.error('Partner API could not start', { errorName: error instanceof Error ? error.name : 'unknown' });
      return null;
    }
  }

  /**
   * What may have changed since the URL was minted: the app, and the climb.
   * Null when either no longer allows the image. Also reads what the token
   * does not carry: the holds, and a card's words.
   */
  async function recheck(runtime: PartnerRuntime, claims: ClimbImageClaims): Promise<PartnerRenderRequest | null> {
    const database = runtime.logbook.feed;
    if (!mayServeImages(await readImageApp(database, claims.clientId), options.requiredTermsVersion)) {
      return null;
    }
    const climb = await loadRenderableClimb(claims.climbUuid, {
      boardType: claims.boardName,
      ...(claims.angle === null ? {} : { angle: claims.angle }),
      database,
    });
    if (!climb || climb.layoutId !== claims.layoutId) {
      return null;
    }
    return buildPartnerRenderRequest(
      {
        climb: {
          boardName: claims.boardName,
          layoutId: claims.layoutId,
          sizeId: claims.sizeId,
          setIds: claims.setIds,
          frames: climb.frames,
          mirrored: claims.mirrored,
        },
        card: climb.card,
      },
      { preset: claims.preset, format: claims.format, theme: claims.theme },
    );
  }
}
