import type { IncomingMessage, ServerResponse } from 'node:http';
import { createPrivateOgImageHeaders } from '@boardsesh/board-render';
import { applyCorsHeaders } from './cors';
import { getPublicClientIp } from '../utils/client-ip';
import { checkRateLimitRedis } from '../utils/redis-rate-limiter';
import { RateLimitError } from '../utils/rate-limiter';
import { logger } from '../utils/logger';
import {
  RenderQueueSaturatedError,
  buildOgFamilyByteKey,
  ensureBoardRendererAvailable,
  renderOgFamilyArt,
} from '../services/board-render';
import { OgFamilyNotFoundError } from '../services/og-family/run-document';
import { CardReadsSaturatedError } from '../services/og-family/card-read-limit';
import {
  loadPlaylistCard,
  loadProfileCard,
  loadSessionJoinCard,
  loadSessionRecapCard,
  loadSetterCard,
} from '../services/og-family/load-cards';
import { loadBoardPlaceCard, loadGymPlaceCard } from '../services/og-family/load-place-cards';
import { PlacePhotoTemporarilyUnavailableError } from '../services/og-family/place-photo';
import type { LoadedOgFamilyCard } from '../services/og-family/card-model';
import {
  loadProfileRecapCard,
  loadProfileRecapSummary,
  type ProfileRecapCardRequest,
  type ProfileRecapSummary,
} from '../services/og-family/load-profile-recap';
import { canonicalTimeZone, isRecapMonthOpen } from '../services/og-family/profile-recap-model';
import { verifyProfileRecapLink } from '../services/og-family/profile-recap-link';
import { admitSignedRecapSummaryRead } from './og-recap-summary-limit';
import { ProfileSummaryInputSchema } from '../validation/schemas';

// The same limits as `/og/climb`: one image per crawl, and a card costs a render.
const RATE_LIMIT_MAX = 120;
const SOCKET_RATE_LIMIT_MAX = 600;
const RATE_LIMIT_WINDOW_MS = 60_000;
const SLOW_RENDER_MS = 1000;

/** `Noto Sans` for the same reason `/og/climb` names it: see `OG_CARD_FONT_FAMILY` there. */
const OG_FAMILY_FONT_FAMILY = process.env.OG_CARD_FONT_FAMILY?.trim() || 'Noto Sans';

/** A session id or playlist uuid: bounded before any database or CPU work. */
const OG_RESOURCE_ID_PATTERN = /^[A-Za-z0-9-]{1,100}$/;

/** A user id: uuid or a Better Auth id, bounded before any database or CPU work. */
const OG_USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
/** Same bound the resolver uses; a setter name can be any script, with spaces. */
const OG_SETTER_NAME_MAX_LENGTH = 100;
const CONTROL_CHARACTER = /\p{Cc}/u;

/** The same shape and bound `gymBySlug` and `boardBySlug` enforce: checked before any database or CPU work. */
const OG_PLACE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const OG_PLACE_SLUG_MAX_LENGTH = 120;

/** A setter name a database and a text renderer can both take. Any script, any spacing, no control characters. */
function isAcceptableSetterName(username: string | null): username is string {
  return !!username && username.length <= OG_SETTER_NAME_MAX_LENGTH && !CONTROL_CHARACTER.test(username);
}

/**
 * The one "no card" answer. Missing, private, ended and refused all answer this,
 * byte for byte, with `no-store`: anything else would say which ids are real.
 */
const NOT_FOUND_BODY = JSON.stringify({ error: 'Not found' });

function sendNotFound(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(404, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(NOT_FOUND_BODY),
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : NOT_FOUND_BODY);
}

function sendSaturated(req: IncomingMessage, res: ServerResponse, message: string): void {
  res.writeHead(503, {
    'Content-Type': 'application/json',
    'Retry-After': '5',
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ error: message }));
}

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  const encoded = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(encoded),
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : encoded);
}

/** Answers a spent limit with the 429 and returns false; anything else is rethrown. */
function answerRateLimit(req: IncomingMessage, res: ServerResponse, error: unknown): false {
  if (!(error instanceof RateLimitError)) {
    throw error;
  }
  res.writeHead(429, {
    'Content-Type': 'application/json',
    'Retry-After': String(error.retryAfterSeconds),
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ error: 'Rate limit exceeded' }));
  return false;
}

/** Applies the IP and peer limits. Returns false when the response has been sent. */
async function passRateLimit(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  try {
    await checkRateLimitRedis(getPublicClientIp(req), 'og-family', RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
    await checkRateLimitRedis(
      req.socket.remoteAddress || 'unknown',
      'og-family-peer',
      SOCKET_RATE_LIMIT_MAX,
      RATE_LIMIT_WINDOW_MS,
    );
    return true;
  } catch (error) {
    return answerRateLimit(req, res, error);
  }
}

/** The summary's limits: www's signed read by its visitor (`og-recap-summary-limit.ts`), anything else by address. */
async function passSummaryRateLimit(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  try {
    if (await admitSignedRecapSummaryRead(req)) {
      return true;
    }
  } catch (error) {
    return answerRateLimit(req, res, error);
  }
  return passRateLimit(req, res);
}

/** A loader that threw: a refusal is the one 404, a full queue a 503, anything else a 500. */
function answerLoadFailure(req: IncomingMessage, res: ServerResponse, error: unknown): void {
  if (error instanceof OgFamilyNotFoundError) {
    sendNotFound(req, res);
    return;
  }
  if (error instanceof CardReadsSaturatedError || error instanceof PlacePhotoTemporarilyUnavailableError) {
    sendSaturated(req, res, error.message);
    return;
  }
  logger.error('[OGFamily] load failed:', error);
  sendJson(req, res, 500, { error: 'Render failed' });
}

/**
 * Shared path after a surface has validated its params: load, gate, render, answer.
 * `extraHeaders` joins a 200 only; every refusal stays the one 404.
 */
async function serveOgFamilyCard(
  req: IncomingMessage,
  res: ServerResponse,
  surface:
    | 'playlist'
    | 'session-join'
    | 'session-recap'
    | 'profile'
    | 'profile-recap'
    | 'setter'
    | 'place-gym'
    | 'place-board',
  load: () => Promise<LoadedOgFamilyCard | null>,
  extraHeaders: Readonly<Record<string, string>> = {},
): Promise<void> {
  if (!(await passRateLimit(req, res))) {
    return;
  }

  // The gate runs here, inside the loader, before the byte cache is touched:
  // the cache is keyed on the drawn data, so a card that went private must never
  // find its old bytes. Nothing below runs for a refused request.
  let card: LoadedOgFamilyCard | null;
  try {
    card = await load();
  } catch (error) {
    answerLoadFailure(req, res, error);
    return;
  }
  if (!card) {
    sendNotFound(req, res);
    return;
  }

  // A card with no board art needs no WASM, so a renderer that failed to boot
  // must not 503 it. Same reasoning as the spray branch in `/og/climb`.
  if (card.art && !(await ensureBoardRendererAvailable())) {
    sendJson(req, res, 503, { error: 'Board renderer unavailable' });
    return;
  }

  const totalT0 = performance.now();
  try {
    const { buffer, contentType, cache, timings } = await renderOgFamilyArt({
      cacheKey: buildOgFamilyByteKey(surface, card.digest),
      art: card.art,
      photo: card.photo,
      content: card.content,
    });
    const totalMs = performance.now() - totalT0;
    const serverTiming = [
      `total;dur=${totalMs.toFixed(1)}`,
      `wasm;dur=${timings.wasmMs.toFixed(1)}`,
      `plane;dur=${timings.planeMs.toFixed(1)}`,
      `compose;dur=${timings.composeMs.toFixed(1)}`,
      `cache;desc=${cache}`,
    ].join(', ');

    const { 'Vercel-CDN-Cache-Control': _vercelOnlyHeader, ...headers } = createPrivateOgImageHeaders({
      contentType,
      serverTiming,
    });
    res.writeHead(200, {
      ...headers,
      ...extraHeaders,
      'Content-Length': buffer.length,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : buffer);

    const logPayload = {
      surface,
      cache,
      totalMs: Math.round(totalMs),
      wasmMs: Math.round(timings.wasmMs),
      bytes: buffer.length,
    };
    if (totalMs > SLOW_RENDER_MS) {
      logger.warn('[OGFamily] served (slow)', logPayload);
    } else {
      logger.info('[OGFamily] served', logPayload);
    }
  } catch (error) {
    if (error instanceof RenderQueueSaturatedError) {
      sendSaturated(req, res, error.message);
      return;
    }
    logger.error('[OGFamily] render failed:', error);
    sendJson(req, res, 500, { error: 'Render failed' });
  }
}

/** GET/HEAD/OPTIONS /og/playlist?uuid=… */
export async function handleOgPlaylist(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  const playlistId = url.searchParams.get('uuid');
  if (!playlistId || !OG_RESOURCE_ID_PATTERN.test(playlistId)) {
    sendNotFound(req, res);
    return;
  }
  await serveOgFamilyCard(req, res, 'playlist', () => loadPlaylistCard(playlistId, OG_FAMILY_FONT_FAMILY));
}

/**
 * GET/HEAD/OPTIONS /og/session?sessionId=…[&variant=join]
 *
 * No variant is the recap. `variant=join` is the invite, and an invite for a
 * session that ended tells the truth by serving the recap instead of saying Join;
 * no recap to serve (nothing visible logged) is the same 404 as a missing session.
 * Any other variant is a 404, so a typo cannot be used to probe an id.
 */
export async function handleOgSession(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  const sessionId = url.searchParams.get('sessionId');
  const variant = url.searchParams.get('variant');
  if (!sessionId || !OG_RESOURCE_ID_PATTERN.test(sessionId) || (variant !== null && variant !== 'join')) {
    sendNotFound(req, res);
    return;
  }
  if (variant === 'join') {
    await serveOgFamilyCard(req, res, 'session-join', async () => {
      const invite = await loadSessionJoinCard(sessionId, OG_FAMILY_FONT_FAMILY);
      return invite ?? loadSessionRecapCard(sessionId, OG_FAMILY_FONT_FAMILY);
    });
    return;
  }
  await serveOgFamilyCard(req, res, 'session-recap', () => loadSessionRecapCard(sessionId, OG_FAMILY_FONT_FAMILY));
}

/** GET/HEAD/OPTIONS /og/profile?user_id=… */
export async function handleOgProfile(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  const userId = url.searchParams.get('user_id');
  if (!userId || !OG_USER_ID_PATTERN.test(userId)) {
    sendNotFound(req, res);
    return;
  }
  await serveOgFamilyCard(req, res, 'profile', () => loadProfileCard(userId, OG_FAMILY_FONT_FAMILY));
}

/** GET/HEAD/OPTIONS /og/setter?username=… */
export async function handleOgSetter(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  const username = url.searchParams.get('username');
  if (!isAcceptableSetterName(username)) {
    sendNotFound(req, res);
    return;
  }
  await serveOgFamilyCard(req, res, 'setter', () => loadSetterCard(username, OG_FAMILY_FONT_FAMILY));
}

/**
 * GET/HEAD/OPTIONS /og/place?kind=gym|board&slug=…
 *
 * A place is reached by its public slug and nothing else: no token or uuid is
 * accepted, so a share link never carries an invite and nothing here can log one.
 */
export async function handleOgPlace(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  const kind = url.searchParams.get('kind');
  const slug = url.searchParams.get('slug');
  if (
    (kind !== 'gym' && kind !== 'board') ||
    !slug ||
    slug.length > OG_PLACE_SLUG_MAX_LENGTH ||
    !OG_PLACE_SLUG_PATTERN.test(slug)
  ) {
    sendNotFound(req, res);
    return;
  }
  if (kind === 'gym') {
    await serveOgFamilyCard(req, res, 'place-gym', () => loadGymPlaceCard(slug, OG_FAMILY_FONT_FAMILY));
    return;
  }
  await serveOgFamilyCard(req, res, 'place-board', () => loadBoardPlaceCard(slug, OG_FAMILY_FONT_FAMILY));
}

/**
 * A signed card is a private profile's, opened by its owner for whoever holds the
 * link. It is already `private, no-store` like every family card; it is also
 * kept out of search and image indexes.
 */
const SIGNED_RECAP_HEADERS: Readonly<Record<string, string>> = { 'X-Robots-Tag': 'noindex, noimageindex' };

/**
 * The recap request, or null for the 404. Everything is checked before any
 * database work: the values as `profileSummary` checks them, the owner's
 * signature over the exact values when the link carries one, and the month
 * against the zone's calendar. The zone is then canonicalised, so spellings of
 * one zone share one cache entry and a caller cannot mint fresh work from them.
 */
function readProfileRecapRequest(url: URL, now: number): ProfileRecapCardRequest | null {
  const { searchParams } = url;
  const userId = searchParams.get('userId');
  const month = searchParams.get('month');
  const rawTimeZone = searchParams.get('timeZone');
  const rawBoardType = searchParams.get('boardType');
  const exp = searchParams.get('exp');
  const sig = searchParams.get('sig');
  if (!userId || !OG_USER_ID_PATTERN.test(userId) || !month) {
    return null;
  }
  const parsed = ProfileSummaryInputSchema.safeParse({
    period: 'month',
    month,
    timeZone: rawTimeZone,
    boardType: rawBoardType,
  });
  if (!parsed.success) {
    return null;
  }

  // Half a signature is no signature. Either way the answer is the one 404, so
  // a caller learns nothing about the profile from a broken link.
  const signed = exp !== null || sig !== null;
  if (
    signed &&
    (exp === null ||
      sig === null ||
      rawTimeZone === null ||
      !verifyProfileRecapLink({ userId, month, timeZone: rawTimeZone, boardType: rawBoardType }, exp, sig, now))
  ) {
    return null;
  }

  const timeZone = canonicalTimeZone(parsed.data.timeZone);
  if (!isRecapMonthOpen(month, timeZone, now)) {
    return null;
  }
  return { userId, month, timeZone, boardType: parsed.data.boardType ?? null, signedByOwner: signed };
}

/**
 * GET/HEAD/OPTIONS /og/profile-recap?userId=…&month=YYYY-MM&timeZone=…[&boardType=…][&exp=…&sig=…]
 *
 * One climber's month (epic #8682). Unsigned, it is the card a stranger may see:
 * a private profile, a missing or deleted account, a month with no visible send
 * and every malformed value all answer the family's one 404. Signed by the owner
 * (`createProfileRecapShareLink`), it also opens a private profile's card.
 */
export async function handleOgProfileRecap(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  const request = readProfileRecapRequest(url, Date.now());
  if (!request) {
    sendNotFound(req, res);
    return;
  }
  await serveOgFamilyCard(
    req,
    res,
    'profile-recap',
    () => loadProfileRecapCard(request, OG_FAMILY_FONT_FAMILY),
    request.signedByOwner ? SIGNED_RECAP_HEADERS : {},
  );
}

/**
 * GET/HEAD/OPTIONS /og/profile-recap/summary?<exactly the card's query>
 *
 * The words www's recap share page (`/profile/{id}/recap/{month}`) prints
 * beside the card: the climber's name and the card's headline numbers, as JSON.
 * The same validation, signature check, rate limits, gate and held parts as the
 * image, so the page and its `og:image` answer together: every refusal is the
 * family's one 404, byte for byte, and a 200 here means the image draws.
 *
 * Never kept by any cache: a signed answer is a private profile's, and an
 * unsigned one must stop the moment the profile turns private. Nothing about
 * the request is logged, so a signature never reaches a log line.
 */
export async function handleOgProfileRecapSummary(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  const request = readProfileRecapRequest(url, Date.now());
  if (!request) {
    sendNotFound(req, res);
    return;
  }
  if (!(await passSummaryRateLimit(req, res))) {
    return;
  }
  let summary: ProfileRecapSummary | null;
  try {
    summary = await loadProfileRecapSummary(request, OG_FAMILY_FONT_FAMILY);
  } catch (error) {
    answerLoadFailure(req, res, error);
    return;
  }
  if (!summary) {
    sendNotFound(req, res);
    return;
  }
  const encoded = JSON.stringify(summary);
  res.writeHead(200, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(encoded),
    'Cache-Control': 'private, no-store',
    'CDN-Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : encoded);
}

type OgFamilyRoute = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

/** Every family card by path. A Map, so no inherited name (`__proto__`, `constructor`) is ever a route. */
const OG_FAMILY_ROUTES: ReadonlyMap<string, OgFamilyRoute> = new Map([
  ['/og/playlist', handleOgPlaylist],
  ['/og/session', handleOgSession],
  ['/og/profile', handleOgProfile],
  ['/og/profile-recap', handleOgProfileRecap],
  ['/og/profile-recap/summary', handleOgProfileRecapSummary],
  ['/og/setter', handleOgSetter],
  ['/og/place', handleOgPlace],
]);

/** The family handler for `pathname`, or undefined when it is not a family card. */
export function ogFamilyRouteFor(pathname: string): OgFamilyRoute | undefined {
  return OG_FAMILY_ROUTES.get(pathname);
}
