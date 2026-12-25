import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';

// graphql-request throws ClientError-shaped errors carrying response.errors[].
// Surface the first server message when present so backend guidance reaches the
// user verbatim (e.g. "This Instagram post isn't available", "already attached
// to <other climb>", "Instagram is temporarily blocking us"); otherwise return
// null so the caller can fall back to a generic toast string. Never leaks fetch
// internals.
type GraphqlErrorLike = {
  message?: string;
  extensions?: {
    code?: unknown;
    retryAfterSeconds?: unknown;
    [key: string]: unknown;
  } | null;
};

function isGraphqlErrorLike(error: unknown): error is GraphqlErrorLike {
  return error !== null && typeof error === 'object';
}

export function getGraphqlErrors(error: unknown): GraphqlErrorLike[] {
  if (!error || typeof error !== 'object') {
    return [];
  }
  const response = (error as { response?: { errors?: GraphqlErrorLike[] } }).response;
  if (Array.isArray(response?.errors)) {
    return response.errors.filter(isGraphqlErrorLike);
  }
  const graphqlErrors = (error as { graphqlErrors?: GraphqlErrorLike[] }).graphqlErrors;
  return Array.isArray(graphqlErrors) ? graphqlErrors.filter(isGraphqlErrorLike) : [];
}

export function extractGraphqlMessage(error: unknown): string | null {
  const first = getGraphqlErrors(error)[0]?.message;
  if (typeof first === 'string' && first.length > 0) {
    return first;
  }
  return null;
}

/**
 * The first GraphQL error's `extensions.code`, or null.
 *
 * A code, never the message text: the server's prose is not a contract and is
 * not translated, so a client that string-matches it stops recognising the case
 * the first time somebody rewords an error.
 */
export function extractGraphqlCode(error: unknown): string | null {
  const code = getGraphqlErrors(error)[0]?.extensions?.code;
  return typeof code === 'string' ? code : null;
}

export { isSprayFirstSendGradeRequired } from '@boardsesh/offline-sync/error-classification';

/** Read structured server backpressure without inspecting messages or request variables. */
export function readGraphqlRateLimit(error: unknown): {
  operation: string | null;
  retryAfterSeconds: number | null;
} | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const record = error as {
    extensions?: GraphqlErrorLike['extensions'];
    response?: { errors?: unknown };
    graphqlErrors?: unknown;
  };
  const candidates = [
    record.extensions,
    ...(Array.isArray(record.response?.errors)
      ? record.response.errors.filter(isGraphqlErrorLike).map((graphqlError) => graphqlError.extensions)
      : []),
    ...(Array.isArray(record.graphqlErrors)
      ? record.graphqlErrors.filter(isGraphqlErrorLike).map((graphqlError) => graphqlError.extensions)
      : []),
  ];
  const extensions = candidates.find((candidate) => candidate?.code === 'RATE_LIMITED');
  if (!extensions) {
    return null;
  }
  const delay = extensions.retryAfterSeconds;
  return {
    operation: typeof extensions.operation === 'string' ? extensions.operation : null,
    retryAfterSeconds: typeof delay === 'number' && Number.isFinite(delay) && delay >= 0 ? delay : null,
  };
}

export function isGraphqlRateLimitedError(error: unknown): boolean {
  return readGraphqlRateLimit(error) !== null;
}

const GRAPHQL_VALIDATION_FAILED = 'GRAPHQL_VALIDATION_FAILED';

// Sentry fingerprint entries must stay short. Validation messages are built by
// graphql-js from the schema and our own static query documents ('Cannot query
// field "x" on type "Y".'), never from variables, but a "Did you mean" list can
// run long, so cap it.
const MAX_VALIDATION_MESSAGE_LENGTH = 200;

/**
 * The backend rejected the request document itself: it asks for a field,
 * argument or type the running schema does not have. This is a schema mismatch
 * between this bundle and the backend (an OTA that shipped before its backend
 * change, or a field removed while installed builds still query it). Retrying
 * cannot help, and Yoga tags every such error GRAPHQL_VALIDATION_FAILED.
 */
export function isGraphqlValidationFailedError(error: unknown): boolean {
  return hasGraphqlErrorCode(error, GRAPHQL_VALIDATION_FAILED);
}

const MAX_CAUSE_DEPTH = 5;

// Walks the same shapes `hasGraphqlErrorCode` accepts (a bounded `.cause`
// chain, a top-level `errors` array, graphql-request's `response.errors`, and a
// re-thrown GraphQLError carrying `extensions` itself), so an error the
// predicate matches never reads back as 'unknown'.
function findValidationFailedMessage(error: unknown, depth: number): string | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const record = error as { errors?: unknown; extensions?: GraphqlErrorLike['extensions']; message?: unknown };

  const candidates = [
    ...(Array.isArray(record.errors) ? (record.errors as GraphqlErrorLike[]) : []),
    ...getGraphqlErrors(error),
  ];
  const validationError = candidates.find(
    (graphqlError) => graphqlError?.extensions?.code === GRAPHQL_VALIDATION_FAILED,
  );
  if (typeof validationError?.message === 'string' && validationError.message.length > 0) {
    return validationError.message;
  }

  if (record.extensions?.code === GRAPHQL_VALIDATION_FAILED && typeof record.message === 'string' && record.message) {
    return record.message;
  }

  const cause = (error as { cause?: unknown }).cause;
  if (depth < MAX_CAUSE_DEPTH && cause !== undefined && cause !== error) {
    return findValidationFailedMessage(cause, depth + 1);
  }
  return null;
}

/** The first validation message, bounded for use as a Sentry fingerprint. */
export function readGraphqlValidationFailedMessage(error: unknown): string {
  const message = findValidationFailedMessage(error, 0);
  if (!message) {
    return 'unknown';
  }
  return message.slice(0, MAX_VALIDATION_MESSAGE_LENGTH);
}

// The backend's `requireAuthenticated` guard throws this exact message (a plain
// Error, so no extensions.code) whenever a session-only resolver runs without a
// signed-in user. graphql-request surfaces it as a ClientError carrying
// response.errors[].
const AUTH_REQUIRED_MESSAGE = 'Authentication required to perform this operation';

/**
 * An *expected* authentication failure: a session-only query ran without a
 * session (e.g. on a logged-out cold start) or raced a token expiry. Call sites
 * should gate authed queries with React Query `enabled`, and the 401 interceptor
 * already forces sign-out, so these carry no action — error tracking drops them.
 * Matches only the exact backend message / UNAUTHENTICATED code so genuine
 * authorization faults still surface.
 */
export function isExpectedAuthError(error: unknown): boolean {
  return getGraphqlErrors(error).some(
    (graphqlError) =>
      graphqlError.message === AUTH_REQUIRED_MESSAGE || graphqlError.extensions?.code === 'UNAUTHENTICATED',
  );
}

// attachBetaLink rejections the user resolves themselves by picking a different
// climb or post: a bad/private Instagram link, the same or another climb already
// owns the video, the tick is an attempt (not a send), the tick is for a
// different climb/board/angle, or an admin took the video off this climb or off
// every one (docs/product/beta-link-reports.md). These surface as an inline message on the share
// sheet and carry no engineering signal. Deliberately excludes BETA_LINK_INTERNAL
// / BETA_LINK_INSERT_FAILED (genuine write faults) and FORBIDDEN, which still report.
const EXPECTED_BETA_VALIDATION_CODES = new Set([
  'INSTAGRAM_BETA_VALIDATION',
  'BETA_LINK_TICK_NOT_ASCENT',
  'BETA_LINK_TICK_MISMATCH',
  'BETA_LINK_TICK_ALREADY_LINKED',
  'BETA_LINK_TAKEN_OFF',
  'BETA_LINK_NOT_THIS_CLIMB',
]);

/**
 * An *expected* beta-video attach rejection — a user-facing validation the
 * climber fixes themselves (the share sheet shows the backend's guidance inline).
 * Error tracking drops these so the genuine attach faults stay visible.
 */
export function isExpectedBetaValidationError(error: unknown): boolean {
  return getGraphqlErrors(error).some(
    (graphqlError) =>
      typeof graphqlError.extensions?.code === 'string' &&
      EXPECTED_BETA_VALIDATION_CODES.has(graphqlError.extensions.code),
  );
}

/**
 * The wall's owner, and only the wall's owner, may change who can see it.
 *
 * A gym admin or a community moderator can rename a wall and re-gym it, but
 * flipping it public publishes the climber's own photograph to the open web and
 * starts pushing their climbs into feeds — so the server rejects that with
 * `SPRAY_WALL_VISIBILITY_OWNER_ONLY` and the edit screen says so in words next to
 * the control, rather than failing the whole save.
 */
export function isSprayWallVisibilityOwnerOnlyError(error: unknown): boolean {
  return getGraphqlErrors(error).some(
    (graphqlError) => graphqlError.extensions?.code === 'SPRAY_WALL_VISIBILITY_OWNER_ONLY',
  );
}

/**
 * `extensions.code` values the spray API refuses a write with because of where
 * the wall stands in its reset lifecycle (`docs/product/spray-walls.md`, "Archive and
 * reset"). `resetRetired` comes from a later backend release; mapping it now
 * means the copy is in place the day it arrives.
 */
export const SPRAY_WALL_LIFECYCLE_CODES = {
  /** The wall is archived: nothing new can be set on it, and its holds cannot change. */
  archived: 'SPRAY_WALL_ARCHIVED',
  /** An old client called the retired in-place reset. */
  resetRetired: 'SPRAY_WALL_RESET_RETIRED',
  /** Only the wall's owner may reset it. */
  resetOwnerOnly: 'SPRAY_WALL_RESET_OWNER_ONLY',
  /** The wall has never been published, so there is nothing to reset. */
  resetSourceUnpublished: 'SPRAY_WALL_RESET_SOURCE_UNPUBLISHED',
  /** The owner already keeps the maximum number of archived walls. */
  archiveLimitReached: 'SPRAY_WALL_ARCHIVE_LIMIT_REACHED',
} as const;

export type SprayWallLifecycleRefusal = keyof typeof SPRAY_WALL_LIFECYCLE_CODES;

const LIFECYCLE_REFUSAL_BY_CODE = new Map<string, SprayWallLifecycleRefusal>(
  (Object.entries(SPRAY_WALL_LIFECYCLE_CODES) as [SprayWallLifecycleRefusal, string][]).map(([refusal, code]) => [
    code,
    refusal,
  ]),
);

/**
 * Which lifecycle refusal a failed spray write was, or null for anything else.
 *
 * Matched on the code, never on the message text. Reads the code off an error
 * that carries `extensions` itself (`GraphQLOperationError` lifts the first
 * coded error's extensions onto itself) and off a raw graphql-request error.
 */
export function sprayWallLifecycleRefusal(error: unknown): SprayWallLifecycleRefusal | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const lifted = (error as { extensions?: { code?: unknown } | null }).extensions?.code;
  const code = typeof lifted === 'string' ? lifted : extractGraphqlCode(error);
  return code ? (LIFECYCLE_REFUSAL_BY_CODE.get(code) ?? null) : null;
}

/**
 * The refusal that means this device's picture of the wall is out of date: it
 * was archived since the wall was last read. The caller refreshes the wall
 * (`refreshSprayWall`) so the screen catches up.
 */
export function sprayWallRefusalMeansStaleWall(refusal: SprayWallLifecycleRefusal | null): boolean {
  return refusal === 'archived';
}

/**
 * The wall's photo fails the generated-look quality gate, so the server will
 * not store a `wall-crop` / `hold-cutouts` background for it.
 */
export function isSprayWallArtNotAvailableError(error: unknown): boolean {
  return getGraphqlErrors(error).some(
    (graphqlError) => graphqlError.extensions?.code === 'SPRAY_WALL_ART_NOT_AVAILABLE',
  );
}

/** Why the server refused a generated look (`extensions.reason`): `no-pins`, `keystone`, `small-frame`, … */
export function readSprayWallArtRefusalReason(error: unknown): string | null {
  const refusal = getGraphqlErrors(error).find(
    (graphqlError) => graphqlError.extensions?.code === 'SPRAY_WALL_ART_NOT_AVAILABLE',
  );
  const reason = refusal?.extensions?.reason;
  return typeof reason === 'string' ? reason : null;
}

// The board-mutation rejections clients branch on are parsed in
// @boardsesh/graphql so web and mobile read the same shapes. Re-exported here so
// board screens keep a single import for GraphQL error handling.
export {
  isDuplicateBoardError,
  readDuplicateBoardError,
  readExistingWallsError,
  readUnknownBoardConfigError,
  isBoardLimitError,
  isBoardRemovedByGymError,
  isSystemBoardDeleteInsteadError,
  type DuplicateBoardError,
  type ExistingWallErrorCandidate,
  type UnknownBoardConfigField,
} from '@boardsesh/graphql/errors';
