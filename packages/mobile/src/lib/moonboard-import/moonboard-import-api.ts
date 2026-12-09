// The once-off MoonBoard logbook import, as the app calls it: the backend's
// `/api/moonboard-migration/*` routes (docs/backend/moonboard-migration.md).
//
// Linking and asking for the import are separate calls on purpose. Linking only
// checks and stores the MoonBoard login; nothing is copied until the climber
// asks with `requestMoonBoardImport`.
//
// The password goes into one request body and nowhere else: it is never logged,
// never put in an error, never sent to analytics, and never held by a React Query
// mutation (whose cache would keep the variables around after the call).

import { authenticatedFetch } from '../auth-interceptor';
import { BACKEND_URL } from '../env';

export type MoonBoardImportState = 'pending' | 'running' | 'retryable' | 'needs-attention' | 'cancelled' | 'complete';

const IMPORT_STATES: ReadonlySet<string> = new Set<MoonBoardImportState>([
  'pending',
  'running',
  'retryable',
  'needs-attention',
  'cancelled',
  'complete',
]);

/**
 * Why a stopped import needs the climber: MoonBoard turned the saved login down,
 * or the saved login can no longer be read. Both are fixed by entering it again.
 */
export type MoonBoardImportStopReason = 'credentials_rejected' | 'credential_unreadable';

const STOP_REASONS: ReadonlySet<string> = new Set<MoonBoardImportStopReason>([
  'credentials_rejected',
  'credential_unreadable',
]);

/** What `GET /status` says: whether a MoonBoard account is linked, and the latest import for it. */
export type MoonBoardImportStatus = {
  linked: boolean;
  /**
   * Whether the backend would accept a link and an import request right now.
   * `GET /status` answers 200 either way, so this is the only way to tell.
   * Missing (an older server) reads as `false`.
   */
  importOpen: boolean;
  import: {
    requestId: string;
    status: MoonBoardImportState;
    requestedAt: string;
    completedAt: string | null;
    /** Set on a `needs-attention` import the climber can fix by entering the login again. */
    reason: MoonBoardImportStopReason | null;
  } | null;
};

/** Why a call failed, in the terms the screen explains. */
export type MoonBoardImportFailure =
  /** MoonBoard turned the email or username and password down. */
  | { kind: 'wrong-login' }
  /** Too many link attempts; the server says when to try again. */
  | { kind: 'rate-limited'; retryAfterSeconds: number }
  /** MoonBoard could not be reached to check the login. */
  | { kind: 'moonboard-unavailable'; retryAfterSeconds: number }
  /** The import is not switched on (the `moonboard-logbook-import` flag or no credential key), or this server predates it. */
  | { kind: 'not-open' }
  /** Asked for the import with no MoonBoard account linked. */
  | { kind: 'not-linked' }
  /** The Boardsesh session is gone. */
  | { kind: 'signed-out' }
  /** The request never got an answer. */
  | { kind: 'network' }
  /** Anything else. */
  | { kind: 'failed' };

export class MoonBoardImportError extends Error {
  readonly failure: MoonBoardImportFailure;

  constructor(failure: MoonBoardImportFailure) {
    // The kind only: never a response body, a login or a password.
    super(`moonboard_import_${failure.kind}`);
    this.name = 'MoonBoardImportError';
    this.failure = failure;
  }
}

/** The backend's `code` for "the import is not switched on" (`moonboard-migration-gate.ts`). */
export const MOONBOARD_IMPORT_CLOSED_CODE = 'moonboard_import_closed';
/** The backend's 503 body when MoonBoard itself could not be reached. */
export const MOONBOARD_VERIFICATION_UNAVAILABLE_ERROR = 'MoonBoard account verification is temporarily unavailable';
/** The backend's 503 body when it has no key to store a MoonBoard login with: closed, as far as the climber can tell. */
export const MOONBOARD_LINKING_NOT_AVAILABLE_ERROR = 'MoonBoard account linking is not available yet';

/** The backend gives MoonBoard 15 s to answer a login check; this leaves room for the rest. */
const REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_AFTER_SECONDS = 60;
const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;

/** `Retry-After` in whole seconds, clamped to 1 s – 1 day; 60 s when missing or not a number. */
export function parseRetryAfterSeconds(header: string | null): number {
  const trimmed = header?.trim() ?? '';
  if (!/^\d+$/.test(trimmed)) {
    return DEFAULT_RETRY_AFTER_SECONDS;
  }
  return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Number(trimmed)));
}

type ErrorPayload = { error?: unknown; code?: unknown };

/** Map a non-2xx answer to the failure the screen explains. Pure, so every branch is tested. */
export function failureForResponse(
  status: number,
  payload: ErrorPayload,
  retryAfterHeader: string | null,
): MoonBoardImportFailure {
  if (status === 401) {
    return { kind: 'signed-out' };
  }
  // A backend without these routes answers 404: the import is not there yet.
  if (status === 404) {
    return { kind: 'not-open' };
  }
  if (status === 409) {
    return { kind: 'not-linked' };
  }
  if (status === 422) {
    return { kind: 'wrong-login' };
  }
  if (status === 429) {
    return { kind: 'rate-limited', retryAfterSeconds: parseRetryAfterSeconds(retryAfterHeader) };
  }
  if (status === 503) {
    if (payload.code === MOONBOARD_IMPORT_CLOSED_CODE) {
      return { kind: 'not-open' };
    }
    if (payload.error === MOONBOARD_LINKING_NOT_AVAILABLE_ERROR) {
      return { kind: 'not-open' };
    }
    if (payload.error === MOONBOARD_VERIFICATION_UNAVAILABLE_ERROR) {
      return { kind: 'moonboard-unavailable', retryAfterSeconds: parseRetryAfterSeconds(retryAfterHeader) };
    }
  }
  return { kind: 'failed' };
}

/** Accepts only the documented status shape; anything else is a failed read. */
export function parseMoonBoardImportStatus(value: unknown): MoonBoardImportStatus {
  if (typeof value !== 'object' || value === null) {
    throw new MoonBoardImportError({ kind: 'failed' });
  }
  const record = value as Record<string, unknown>;
  if (typeof record.linked !== 'boolean') {
    throw new MoonBoardImportError({ kind: 'failed' });
  }
  // Fails closed: only a boolean true opens the import.
  const importOpen = record.importOpen === true;
  const importRecord = record.import;
  if (importRecord === null || importRecord === undefined) {
    return { linked: record.linked, importOpen, import: null };
  }
  if (typeof importRecord !== 'object') {
    throw new MoonBoardImportError({ kind: 'failed' });
  }
  const job = importRecord as Record<string, unknown>;
  if (
    typeof job.requestId !== 'string' ||
    typeof job.status !== 'string' ||
    !IMPORT_STATES.has(job.status) ||
    typeof job.requestedAt !== 'string' ||
    (job.completedAt !== null && typeof job.completedAt !== 'string')
  ) {
    throw new MoonBoardImportError({ kind: 'failed' });
  }
  return {
    linked: record.linked,
    importOpen,
    import: {
      requestId: job.requestId,
      status: job.status as MoonBoardImportState,
      requestedAt: job.requestedAt,
      completedAt: job.completedAt as string | null,
      // An unknown or missing reason is no reason: the ready step's "try again" covers it.
      reason:
        typeof job.reason === 'string' && STOP_REASONS.has(job.reason)
          ? (job.reason as MoonBoardImportStopReason)
          : null,
    },
  };
}

async function readPayload(response: Response): Promise<ErrorPayload> {
  try {
    const payload: unknown = await response.json();
    return typeof payload === 'object' && payload !== null ? (payload as ErrorPayload) : {};
  } catch {
    return {};
  }
}

async function call(path: string, init: RequestInit): Promise<MoonBoardImportStatus> {
  let response: Response;
  try {
    response = await authenticatedFetch(`${BACKEND_URL.replace(/\/+$/, '')}/api/moonboard-migration${path}`, {
      ...init,
      headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    // Dropped on purpose: a transport error can quote the request.
    throw new MoonBoardImportError({ kind: 'network' });
  }
  if (!response.ok) {
    throw new MoonBoardImportError(
      failureForResponse(response.status, await readPayload(response), response.headers.get('Retry-After')),
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new MoonBoardImportError({ kind: 'failed' });
  }
  return parseMoonBoardImportStatus(body);
}

export function fetchMoonBoardImportStatus(): Promise<MoonBoardImportStatus> {
  return call('/status', { method: 'GET' });
}

/** Checks the login with MoonBoard and stores it encrypted. Copies nothing. */
export function linkMoonBoardAccount(username: string, password: string): Promise<MoonBoardImportStatus> {
  return call('/account', { method: 'POST', body: JSON.stringify({ username: username.trim(), password }) });
}

/** The climber's explicit go-ahead for the once-off import of the linked account. */
export function requestMoonBoardImport(): Promise<MoonBoardImportStatus> {
  return call('/request', { method: 'POST', body: '{}' });
}

/** Deletes the stored login and stops an import that has not finished. Copied climbs stay. */
export function unlinkMoonBoardAccount(): Promise<MoonBoardImportStatus> {
  return call('/account', { method: 'DELETE', body: '{}' });
}

/** The failure behind any error a call threw; an unknown error reads as `failed`. */
export function moonBoardImportFailureOf(error: unknown): MoonBoardImportFailure {
  return error instanceof MoonBoardImportError ? error.failure : { kind: 'failed' };
}
