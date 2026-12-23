/**
 * The OpenAPI registry for the public /v1 API: every route, its security and
 * every response an app has to handle. Schemas live in ./schemas.
 */
import { OpenAPIRegistry, type ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  PublicShareQuerySchema,
  PublicSharePreviewSchema,
  KILTER_PREVIEWS_PER_ADDRESS,
  KilterPreviewQuerySchema,
  KilterPreviewSchema,
} from './kilter-previews';
import {
  CreateWorkoutSchema,
  WorkoutCreatedSchema,
  WorkoutResponseSchema,
  WorkoutListQuerySchema,
  WorkoutListSchema,
  WorkoutConflictSchema,
} from './workouts';
import {
  FINISHED_WORKOUT_RETENTION_DAYS,
  WORKOUT_RESULT_MAX_TICKS,
  WORKOUT_SPEC_MAX_BYTES,
  WORKOUTS_PER_APP_PER_DAY,
  WORKOUTS_PER_CLIMBER_PER_DAY,
  WORKOUTS_PER_CONNECTION_SLOT_PER_DAY,
} from './workout-limits';
import {
  API_ORIGIN,
  ApiErrorResponseSchema,
  BoardTypeSchema,
  CLIMB_IMAGE_MAX_TICKS,
  ClimbImageParamsSchema,
  ClimbImageSchema,
  ClimbImagesQuerySchema,
  ClimbImagesResponseSchema,
  UnavailableClimbImageSchema,
  LogbookChangesQuerySchema,
  LogbookChangesResponseSchema,
  MeResponseSchema,
  TickChangeSchema,
  TickDeletedChangeSchema,
  TickParamsSchema,
  TickSchema,
  TickStatusSchema,
  UnknownLogbookChangeSchema,
  PartnerSessionSchema,
  SessionChangeSchema,
  SessionDeletedChangeSchema,
  SessionParamsSchema,
} from './schemas';

export { API_ORIGIN };
const OAUTH_BASE_URL = `${API_ORIGIN}/api/auth/oauth2`;

/** The name of the OAuth security scheme, as the routes refer to it. */
const OAUTH_SCHEME = 'boardseshOAuth';

/** Scopes the routes in this document use. Workout scopes join in milestone 3. */
export const PUBLIC_API_SCOPES = {
  'logbook:read': 'Every tick the climber has logged, on every board, including ones they keep private on Boardsesh.',
  'sessions:read':
    'Completed sessions, including private recaps and the climber’s full workouts supplied by Boardsesh or other apps. Used with logbook:read.',
  'profile:read': "The climber's display name and avatar.",
  'workouts:read': 'Read workouts your app created, including results.',
  'workouts:write': 'Create and cancel workouts for the climber.',
  offline_access: 'Receive a refresh token to keep accessing the other granted scopes while the climber is away.',
} as const;

export type PublicApiScope = keyof typeof PUBLIC_API_SCOPES;

/** Any valid access token, whatever its scopes. */
const ANY_SCOPE = [{ [OAUTH_SCHEME]: [] }];
const requireScope = (scope: PublicApiScope) => [{ [OAUTH_SCHEME]: [scope] }];

const RateLimitHeadersSchema = z.object({
  'Boardsesh-Request-Id': z.string().openapi({ description: 'Quote this when something looks wrong.' }),
  'RateLimit-Limit': z.number().int().openapi({ description: 'Request ceiling of the tightest limit that applies.' }),
  'RateLimit-Remaining': z.number().int().openapi({ description: 'Requests left in the current window.' }),
  'RateLimit-Reset': z.number().int().openapi({ description: 'Seconds until the window resets.' }),
});

const RetryAfterHeadersSchema = RateLimitHeadersSchema.extend({
  'Retry-After': z.number().int().openapi({ description: 'Seconds to wait before retrying.' }),
});

const MaybeRetryAfterHeadersSchema = RateLimitHeadersSchema.extend({
  'Retry-After': z.number().int().optional().openapi({ description: 'Seconds to wait before retrying, when known.' }),
});

const jsonContent = (schema: z.ZodType) => ({ 'application/json': { schema } });

function successResponse(description: string, schema: z.ZodType): ResponseConfig {
  return { description, headers: RateLimitHeadersSchema, content: jsonContent(schema) };
}

function errorResponse(description: string): ResponseConfig {
  return { description, headers: RateLimitHeadersSchema, content: jsonContent(ApiErrorResponseSchema) };
}

const UNAUTHORIZED = errorResponse(
  '`invalid_token`: the access token expired or was revoked. Refresh once and retry; on `invalid_grant`, stop and reconnect.',
);
const FORBIDDEN = errorResponse('`insufficient_scope`: the token lacks `logbook:read`.');
const RATE_LIMITED: ResponseConfig = {
  description: '`rate_limited`: over the limit. Wait for `Retry-After`.',
  headers: RetryAfterHeadersSchema,
  content: jsonContent(ApiErrorResponseSchema),
};
const SERVER_ERROR: ResponseConfig = {
  description: '`server_error`: our fault. Retry with backoff.',
  headers: MaybeRetryAfterHeadersSchema,
  content: jsonContent(ApiErrorResponseSchema),
};

/** The image URL answers anyone, so it names no limit on success: its cached copies are shared. */
const ImageHeadersSchema = z.object({
  'Boardsesh-Request-Id': z.string().openapi({ description: 'Quote this when something looks wrong.' }),
  'Cache-Control': z.string().openapi({
    description: '`public, max-age=N, s-maxage=N`: at most a day, never past `expiresAt`.',
  }),
  'Access-Control-Allow-Origin': z.literal('*').openapi({ description: 'Any site may show the image.' }),
});
const PublicHeadersSchema = z.object({
  'Boardsesh-Request-Id': z.string().openapi({ description: 'Quote this when something looks wrong.' }),
  'Access-Control-Allow-Origin': z.literal('*').openapi({ description: 'Any site may read this response.' }),
});
const ImageRetryAfterHeadersSchema = PublicHeadersSchema.extend(RetryAfterHeadersSchema.shape);
const PublicMaybeRetryAfterHeadersSchema = PublicHeadersSchema.extend({
  'Retry-After': z.number().int().optional().openapi({ description: 'Seconds to wait before retrying, when known.' }),
});
const BINARY_SCHEMA = z.string().openapi({ type: 'string', format: 'binary' });

function publicErrorResponse(description: string): ResponseConfig {
  return { description, headers: PublicHeadersSchema, content: jsonContent(ApiErrorResponseSchema) };
}

export function createPublicApiRegistry(): OpenAPIRegistry {
  const registry = new OpenAPIRegistry();

  registry.registerComponent('securitySchemes', OAUTH_SCHEME, {
    type: 'oauth2',
    description: 'OAuth 2.0 authorization code flow with PKCE (S256). Tokens are opaque.',
    flows: {
      authorizationCode: {
        authorizationUrl: `${OAUTH_BASE_URL}/authorize`,
        tokenUrl: `${OAUTH_BASE_URL}/token`,
        refreshUrl: `${OAUTH_BASE_URL}/token`,
        scopes: { ...PUBLIC_API_SCOPES },
      },
    },
  });

  // Registered so the published anyOf and the enums can refer to them by name.
  registry.register('BoardType', BoardTypeSchema);
  registry.register('TickStatus', TickStatusSchema);
  registry.register('Tick', TickSchema);
  registry.register('TickChange', TickChangeSchema);
  registry.register('TickDeletedChange', TickDeletedChangeSchema);
  registry.register('PartnerSession', PartnerSessionSchema);
  registry.register('SessionChange', SessionChangeSchema);
  registry.register('SessionDeletedChange', SessionDeletedChangeSchema);
  registry.register('UnknownLogbookChange', UnknownLogbookChangeSchema);
  registry.register('ClimbImage', ClimbImageSchema);
  registry.register('UnavailableClimbImage', UnavailableClimbImageSchema);

  registry.registerPath({
    method: 'get',
    path: '/v1/me',
    operationId: 'getMe',
    summary: 'Who is connected',
    description:
      'Works with any valid access token. `displayName` and `avatarUrl` are present only when the token has `profile:read`.',
    security: ANY_SCOPE,
    responses: {
      200: successResponse('The connected climber, as seen by your app.', MeResponseSchema),
      401: UNAUTHORIZED,
      429: RATE_LIMITED,
      '5XX': SERVER_ERROR,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/v1/connection',
    operationId: 'deleteConnection',
    summary: 'Disconnect this app from the climber',
    description:
      'Ends the connection this token belongs to: every token family, remembered consent and pending code. Needs no additional scope. Idempotent, but a retry may return `401`; `401` alone does not prove an earlier request succeeded.',
    security: ANY_SCOPE,
    responses: {
      204: { description: 'The connection is disconnected.', headers: RateLimitHeadersSchema },
      401: UNAUTHORIZED,
      429: RATE_LIMITED,
      '5XX': SERVER_ERROR,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/logbook/changes',
    operationId: 'getLogbookChanges',
    summary: 'Read the logbook: first complete download and every later update',
    security: requireScope('logbook:read'),
    request: { query: LogbookChangesQuerySchema },
    responses: {
      200: successResponse('One page of changes, in order.', LogbookChangesResponseSchema),
      400: errorResponse(
        '`invalid_request` for a bad parameter, `invalid_cursor` for a cursor this API did not issue.',
      ),
      401: UNAUTHORIZED,
      403: FORBIDDEN,
      410: errorResponse('`cursor_expired`: persist that a full sync is required, then start without a cursor.'),
      429: RATE_LIMITED,
      '5XX': SERVER_ERROR,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/logbook/ticks/{id}',
    operationId: 'getLogbookTick',
    summary: 'Read one tick',
    security: requireScope('logbook:read'),
    request: { params: TickParamsSchema },
    responses: {
      200: successResponse('The tick.', TickSchema),
      401: UNAUTHORIZED,
      403: FORBIDDEN,
      404: errorResponse("`not_found`: the tick was deleted or is not this climber's."),
      429: RATE_LIMITED,
      '5XX': SERVER_ERROR,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/logbook/sessions/{id}',
    operationId: 'getLogbookSession',
    summary: 'Read a completed session and the climber’s workout',
    description: `Uses the opaque session export id. Requires both logbook:read and sessions:read. Active sessions, permanent gym sessions and sessions the climber neither created nor durably joined are not available. A session whose workout holds more than ${WORKOUT_RESULT_MAX_TICKS.toLocaleString('en-US')} ticks answers 503 with a message naming the limit; contact Boardsesh support.`,
    security: [{ [OAUTH_SCHEME]: ['logbook:read', 'sessions:read'] }],
    request: { params: SessionParamsSchema },
    responses: {
      200: successResponse('The completed session and connected climber’s own workout.', PartnerSessionSchema),
      401: UNAUTHORIZED,
      403: errorResponse('Missing logbook:read or sessions:read.'),
      404: errorResponse('Session not found or not eligible for this climber.'),
      429: RATE_LIMITED,
      '5XX': SERVER_ERROR,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/logbook/images',
    operationId: 'getClimbImages',
    summary: "Get image URLs for the climbs of a climber's ticks",
    description: `One image URL per tick, for up to ${CLIMB_IMAGE_MAX_TICKS} ticks. Each image is the climb as Boardsesh draws it, with the Boardsesh credit, and its URL works without a token until \`expiresAt\`. Counts as one request against your limits. Your app must have accepted the developer terms that cover climb images; until it has, every call answers \`403 terms_required\`.`,
    security: requireScope('logbook:read'),
    request: { query: ClimbImagesQuerySchema },
    responses: {
      200: successResponse('One entry per tick: an image, or why there is none.', ClimbImagesResponseSchema),
      400: errorResponse('`invalid_request`: a bad parameter, named in `field`.'),
      401: UNAUTHORIZED,
      403: errorResponse(
        '`insufficient_scope`: the token lacks `logbook:read`. `terms_required`: your app has not accepted the developer terms that cover climb images; accept them in the developer console.',
      ),
      404: errorResponse('`not_found`: climb images are not available yet.'),
      429: RATE_LIMITED,
      '5XX': SERVER_ERROR,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/images/{token}.{ext}',
    operationId: 'getClimbImage',
    summary: 'Fetch a climb image',
    description:
      'The URL from `GET /v1/logbook/images`. Needs no token, so it works in an `<img>` on any site. `HEAD` answers the same headers without the body. A cached copy may be served for up to a day, never past `expiresAt`.',
    security: [],
    request: { params: ClimbImageParamsSchema },
    responses: {
      200: {
        description: 'The image.',
        headers: ImageHeadersSchema,
        content: {
          'image/webp': { schema: BINARY_SCHEMA },
          'image/png': { schema: BINARY_SCHEMA },
          'image/jpeg': { schema: BINARY_SCHEMA },
        },
      },
      404: publicErrorResponse(
        '`not_found`: no such image, or it can no longer be shown (the climb was removed or became a draft, or your app was suspended). Stop showing it.',
      ),
      410: publicErrorResponse(
        '`url_expired`: the URL is past `expiresAt`, or was signed with a key Boardsesh has since retired. Mint a new one with `GET /v1/logbook/images`.',
      ),
      429: {
        description: '`rate_limited`: too many image requests. Wait for `Retry-After`.',
        headers: ImageRetryAfterHeadersSchema,
        content: jsonContent(ApiErrorResponseSchema),
      },
      '5XX': {
        description: '`server_error`: our fault, or images are busy (`503` with `Retry-After`). Retry with backoff.',
        headers: PublicMaybeRetryAfterHeadersSchema,
        content: jsonContent(ApiErrorResponseSchema),
      },
    },
  });

  const WORKOUT_RESULTS_LIMIT_NOTE = `Results hold at most ${WORKOUT_RESULT_MAX_TICKS.toLocaleString('en-US')} ticks; a finished workout with more is served without results and with resultsOmitted: too_large.`;
  const workoutErrors = {
    400: errorResponse('Invalid request.'),
    401: UNAUTHORIZED,
    403: errorResponse('Missing workout scope.'),
    404: errorResponse('Workout not found for this app and climber.'),
    409: successResponse(
      'Duplicate reference, workout cap or lifecycle conflict. A duplicate includes the existing workout.',
      WorkoutConflictSchema,
    ),
    413: errorResponse('Body over 64 KB.'),
    422: errorResponse(
      `Invalid block or idempotency mismatch. A spec over ${WORKOUT_SPEC_MAX_BYTES / 1024} KB as stored names field "body".`,
    ),
    429: RATE_LIMITED,
    '5XX': SERVER_ERROR,
  };
  registry.registerPath({
    method: 'post',
    path: '/v1/workouts',
    operationId: 'createWorkout',
    summary: 'Plan a workout',
    description: `Your app may create ${WORKOUTS_PER_CLIMBER_PER_DAY} workouts for one climber in any 24 hours, and across all its climbers ${WORKOUTS_PER_APP_PER_DAY.toLocaleString('en-US')} or ${WORKOUTS_PER_CONNECTION_SLOT_PER_DAY} per climber its connection cap allows, whichever is more. Past the per-climber limit, Boardsesh answers 429 workout_daily_limit; past the app-wide limit it may, once the changelog says so. A replayed Idempotency-Key returns the original workout, even at a limit, and does not count.`,
    security: requireScope('workouts:write'),
    request: {
      headers: z.object({ 'Idempotency-Key': z.uuid() }),
      body: { required: true, content: jsonContent(CreateWorkoutSchema) },
    },
    responses: {
      201: successResponse('Created workout. Replayed keys return the original response.', WorkoutCreatedSchema),
      ...workoutErrors,
      429: {
        ...RATE_LIMITED,
        description:
          '`rate_limited`: over a request limit. `workout_daily_limit`: over a 24-hour workout limit. Wait for `Retry-After`.',
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/workouts',
    operationId: 'listWorkouts',
    summary: 'Read your workouts',
    description: `${WORKOUT_RESULTS_LIMIT_NOTE} A page that includes many results can end before limit with hasMore true.`,
    security: requireScope('workouts:read'),
    request: { query: WorkoutListQuerySchema },
    responses: { 200: successResponse('Workouts for this app and climber.', WorkoutListSchema), ...workoutErrors },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/workouts/{id}',
    operationId: 'getWorkout',
    summary: 'Read a workout and its results',
    description: `${WORKOUT_RESULTS_LIMIT_NOTE} A workout that stopped without running (cancelled, expired, or revoked before it started) keeps its id, status, externalRef and blocks, but Boardsesh may remove its notes and each block's label, instructions and externalRef ${FINISHED_WORKOUT_RETENTION_DAYS} days after it stopped.`,
    security: requireScope('workouts:read'),
    request: { params: z.object({ id: z.string().min(1) }) },
    responses: { 200: successResponse('Workout and current results.', WorkoutResponseSchema), ...workoutErrors },
  });
  registry.registerPath({
    method: 'delete',
    path: '/v1/workouts/{id}',
    operationId: 'cancelWorkout',
    summary: 'Cancel an unstarted workout',
    security: requireScope('workouts:write'),
    request: { params: z.object({ id: z.string().min(1) }) },
    responses: { 204: { description: 'Cancelled.', headers: RateLimitHeadersSchema }, ...workoutErrors },
  });
  const previewErrors = {
    400: publicErrorResponse('Supply only the parameters defined for this preview route, once each.'),
    404: publicErrorResponse('No suitable public preview. The JPEG also returns 404 when image is null.'),
    429: {
      ...publicErrorResponse('Rate limited. Wait for Retry-After before retrying.'),
      headers: PublicHeadersSchema.extend({ 'Retry-After': RetryAfterHeadersSchema.shape['Retry-After'] }),
    },
    500: publicErrorResponse('Unexpected error. Retry with backoff.'),
    503: {
      ...publicErrorResponse('Preview service unavailable. Retry later.'),
      headers: PublicMaybeRetryAfterHeadersSchema,
    },
  };
  const imageOptions = {
    surface: z.literal('reddit').optional().openapi({
      description: 'Use the Reddit comment layout without the app icon or wordmark. Omit for the standard card.',
    }),
  };
  const previewRequest = {
    method: 'get' as const,
    security: [],
    description: `Boardsesh Links previews one shared public climb without OAuth. Send only the UUID and angle from the link. There is no search, logbook access or raw hold data. All preview routes share a limit of ${KILTER_PREVIEWS_PER_ADDRESS} requests per minute per client address.`,
    request: { query: KilterPreviewQuerySchema },
  };
  registry.registerPath({
    ...previewRequest,
    path: '/v1/previews/kilter',
    operationId: 'getKilterPreview',
    summary: 'Preview a shared Kilter climb',
    responses: {
      200: {
        description: 'Public climb details and Open Graph metadata for the shared angle.',
        headers: PublicHeadersSchema,
        content: jsonContent(KilterPreviewSchema),
      },
      ...previewErrors,
    },
  });
  registry.registerPath({
    ...previewRequest,
    method: 'post',
    path: '/v1/previews/kilter',
    operationId: 'createKilterPreviewLink',
    summary: 'Preview a public Kilter climb and issue a short link',
    description:
      'Send uuid and angle in the query with an empty body. Reuses the public bse.sh code for this climb and setup. Use url when shortUrl is missing or null. Shares the preview rate limit.',
    responses: {
      200: {
        description: 'Climb preview with a full permalink and optional short link.',
        headers: PublicHeadersSchema,
        content: jsonContent(KilterPreviewSchema),
      },
      ...previewErrors,
    },
  });
  registry.registerPath({
    ...previewRequest,
    request: { query: KilterPreviewQuerySchema.extend(imageOptions) },
    description:
      'Fetch a public climb diagram at its shared angle. The same visibility checks and rate limit apply as for the JSON preview.',
    path: '/v1/previews/kilter.jpg',
    operationId: 'getKilterPreviewImage',
    summary: 'Show a shared Kilter climb as an Aura card',
    responses: {
      200: {
        description: 'The Boardsesh smartlink graphic at the requested angle.',
        headers: PublicHeadersSchema,
        content: { 'image/jpeg': { schema: BINARY_SCHEMA } },
      },
      ...previewErrors,
    },
  });
  const publicRequest = {
    method: 'get' as const,
    security: [],
    description:
      'Supply one public Boardsesh path for a climb, playlist, setter, profile, unsigned monthly recap, session recap, public session invitation, public daily activity, gym or board. The session, activity and board must be visible without the link. Signed and unlisted content is excluded. No OAuth. All preview routes share a limit of 60 requests per minute per address.',
    request: { query: PublicShareQuerySchema },
  };
  registry.registerPath({
    ...publicRequest,
    path: '/v1/previews/share',
    operationId: 'getPublicSharePreview',
    summary: 'Preview a public Boardsesh link',
    responses: {
      200: {
        description: 'Public card text, page URL and optional JPEG URL.',
        headers: PublicHeadersSchema,
        content: jsonContent(PublicSharePreviewSchema),
      },
      ...previewErrors,
    },
  });
  registry.registerPath({
    ...publicRequest,
    request: { query: PublicShareQuerySchema.extend(imageOptions) },
    path: '/v1/previews/share.jpg',
    operationId: 'getPublicSharePreviewImage',
    summary: 'Show a public Boardsesh smartlink graphic',
    responses: {
      200: {
        description: 'The public smartlink card, with visibility rechecked.',
        headers: PublicHeadersSchema,
        content: { 'image/jpeg': { schema: BINARY_SCHEMA } },
      },
      ...previewErrors,
    },
  });
  return registry;
}
