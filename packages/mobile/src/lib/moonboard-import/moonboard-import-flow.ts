// The connect-and-copy screen's state, as pure functions so every branch is
// tested without a renderer.
//
// Two sources make up what the climber sees:
// - the server's status (`GET /status`): linked or not, and the latest import;
// - what this screen is doing right now: one call in flight at most, the last
//   failure, and how long a rate limit asks us to wait.
// The step comes from the first; the busy state and the error from the second.

import type { MoonBoardImportFailure, MoonBoardImportStatus } from './moonboard-import-api';

/** Which part of the screen shows. */
export type MoonBoardImportStep =
  /** The status has not come back yet. */
  | 'loading'
  /** The status could not be read; `failure` says why. */
  | 'load-failed'
  /** No MoonBoard account linked: the login form. */
  | 'connect'
  /** Linked, nothing copied yet (or the last try was cancelled or stopped): "Copy everything over". */
  | 'ready'
  /** Asked for and not finished. */
  | 'in-progress'
  /** Copied. */
  | 'done';

/** The three calls the screen makes. */
export type MoonBoardImportAction = 'link' | 'request' | 'unlink';

/** What an import that is under way is doing, for the line under the title. */
export type MoonBoardImportProgress = 'queued' | 'copying' | 'retrying';

export function moonBoardImportStepFor(
  status: MoonBoardImportStatus | undefined,
  loadFailed: boolean,
): MoonBoardImportStep {
  if (status === undefined) return loadFailed ? 'load-failed' : 'loading';
  if (!status.linked) return 'connect';
  switch (status.import?.status) {
    case undefined:
    case 'cancelled':
    case 'needs-attention':
      return 'ready';
    case 'pending':
    case 'running':
    case 'retryable':
      return 'in-progress';
    case 'complete':
      return 'done';
  }
}

export function moonBoardImportProgressFor(status: MoonBoardImportStatus | undefined): MoonBoardImportProgress | null {
  switch (status?.import?.status) {
    case 'pending':
      return 'queued';
    case 'running':
      return 'copying';
    case 'retryable':
      return 'retrying';
    default:
      return null;
  }
}

/** The last try stopped before it finished, so the ready step says to try again. */
export function moonBoardImportLastTryStopped(status: MoonBoardImportStatus | undefined): boolean {
  return status?.linked === true && status.import?.status === 'needs-attention';
}

export type MoonBoardImportLocalState = {
  /** The call in flight; a second tap while one runs does nothing. */
  busy: MoonBoardImportAction | null;
  /** The last call's failure, until the next call starts or the climber edits the form. */
  failure: { action: MoonBoardImportAction; failure: MoonBoardImportFailure } | null;
  /** Epoch ms before which Connect stays off, when the server asked us to wait. */
  retryAt: number | null;
};

export const INITIAL_MOONBOARD_IMPORT_STATE: MoonBoardImportLocalState = { busy: null, failure: null, retryAt: null };

export type MoonBoardImportEvent =
  | { type: 'started'; action: MoonBoardImportAction }
  | { type: 'succeeded'; action: MoonBoardImportAction }
  | { type: 'failed'; action: MoonBoardImportAction; failure: MoonBoardImportFailure; now: number }
  /** The climber typed in the login form. */
  | { type: 'edited' }
  /** The wait a rate limit asked for has passed. */
  | { type: 'retry-elapsed' };

function waitSecondsOf(failure: MoonBoardImportFailure): number | null {
  return failure.kind === 'rate-limited' || failure.kind === 'moonboard-unavailable' ? failure.retryAfterSeconds : null;
}

export function moonBoardImportReducer(
  state: MoonBoardImportLocalState,
  event: MoonBoardImportEvent,
): MoonBoardImportLocalState {
  switch (event.type) {
    case 'started':
      // One call at a time: a link and a request racing would leave the screen
      // showing whichever answer landed last.
      if (state.busy !== null) return state;
      return { ...state, busy: event.action, failure: null };
    case 'succeeded':
      if (state.busy !== event.action) return state;
      return INITIAL_MOONBOARD_IMPORT_STATE;
    case 'failed': {
      if (state.busy !== event.action) return state;
      const waitSeconds = waitSecondsOf(event.failure);
      return {
        busy: null,
        failure: { action: event.action, failure: event.failure },
        retryAt: waitSeconds === null ? null : event.now + waitSeconds * 1000,
      };
    }
    case 'edited':
      // A new login answers "that didn't work"; it does not answer "wait".
      return state.failure?.failure.kind === 'wrong-login' ? { ...state, failure: null } : state;
    case 'retry-elapsed':
      return {
        ...state,
        retryAt: null,
        failure: state.failure && waitSecondsOf(state.failure.failure) !== null ? null : state.failure,
      };
  }
}

/** Whether Connect can be tapped. */
export function canConnectMoonBoard(
  state: MoonBoardImportLocalState,
  form: { username: string; password: string },
  now: number,
): boolean {
  if (state.busy !== null) return false;
  if (state.retryAt !== null && now < state.retryAt) return false;
  return form.username.trim().length > 0 && form.password.length > 0;
}

/** Whole minutes to wait, at least 1, for the "Try again in N minutes" copy. */
export function retryMinutesFor(failure: MoonBoardImportFailure): number | null {
  const waitSeconds = waitSecondsOf(failure);
  return waitSeconds === null ? null : Math.max(1, Math.ceil(waitSeconds / 60));
}

/** The MoonBoard card's pill and button in Connected apps. */
export type MoonBoardLogbookImportEntryCopy = {
  pill: { key: 'connected' | 'copying' | 'copied' | 'stopped'; tone: 'neutral' | 'positive' | 'warning' } | null;
  button: 'start' | 'request' | 'progress' | 'manage';
};

/** The card's pill and button for a status. */
export function moonBoardLogbookImportEntryCopy(
  status: MoonBoardImportStatus | undefined,
): MoonBoardLogbookImportEntryCopy {
  const state = status?.import?.status;
  const copied = state === 'complete' ? ({ key: 'copied', tone: 'positive' } as const) : null;
  if (!status?.linked) return { pill: copied, button: 'start' };
  switch (state) {
    case 'pending':
    case 'running':
    case 'retryable':
      return { pill: { key: 'copying', tone: 'neutral' }, button: 'progress' };
    case 'complete':
      return { pill: copied, button: 'manage' };
    case 'needs-attention':
      return { pill: { key: 'stopped', tone: 'warning' }, button: 'request' };
    default:
      return { pill: { key: 'connected', tone: 'positive' }, button: 'request' };
  }
}
