// The connect-and-copy screen's state, as pure functions so every branch is
// tested without a renderer.
//
// Two sources make up what the climber sees:
// - the server's status (`GET /status`): whether the import is open, linked or
//   not, and the latest import;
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
  /**
   * The backend would refuse a link or a request right now: "not switched on
   * yet", before any login form. What is already under way or done still shows.
   */
  | 'closed'
  /** No MoonBoard account linked: the login form. */
  | 'connect'
  /**
   * The last import stopped because the saved MoonBoard login no longer works:
   * the login form again, and a fresh request once it links.
   */
  | 'relink'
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

/** A stopped import the climber fixes by entering the MoonBoard login again. */
export function moonBoardImportNeedsRelink(status: MoonBoardImportStatus | undefined): boolean {
  return status?.import?.status === 'needs-attention' && status.import.reason !== null;
}

export function moonBoardImportStepFor(
  status: MoonBoardImportStatus | undefined,
  loadFailed: boolean,
): MoonBoardImportStep {
  if (status === undefined) {
    return loadFailed ? 'load-failed' : 'loading';
  }
  // A finished copy is done for good. The server deletes the saved login when
  // it finishes, so `linked` reads false from then on: never ask for it again.
  if (status.import?.status === 'complete') {
    return 'done';
  }
  // The steps that end in a link or a request need the backend open.
  if (moonBoardImportNeedsRelink(status)) {
    return status.importOpen ? 'relink' : 'closed';
  }
  if (!status.linked) {
    return status.importOpen ? 'connect' : 'closed';
  }
  switch (status.import?.status) {
    case undefined:
    case 'cancelled':
    case 'needs-attention':
      return status.importOpen ? 'ready' : 'closed';
    case 'pending':
    case 'running':
    case 'retryable':
      return 'in-progress';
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

/**
 * What the done step says about the MoonBoard login. The server deletes it when
 * the copy finishes and then reports `linked: false`. While `linked` is still
 * true (a backend without the cleanup yet, or a login saved after the request)
 * the login is stored, so the screen says it can be unlinked instead.
 */
export function moonBoardImportDoneLogin(linked: boolean): 'deleted' | 'unlink' {
  return linked ? 'unlink' : 'deleted';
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
  /** Epoch ms before which Connect stays off: a rate limit, MoonBoard unreachable, or a wrong login. */
  retryAt: number | null;
};

export const INITIAL_MOONBOARD_IMPORT_STATE: MoonBoardImportLocalState = { busy: null, failure: null, retryAt: null };

export type MoonBoardImportEvent =
  | { type: 'started'; action: MoonBoardImportAction }
  | { type: 'succeeded'; action: MoonBoardImportAction }
  | { type: 'failed'; action: MoonBoardImportAction; failure: MoonBoardImportFailure; now: number }
  /**
   * The call answered after the signed-in account changed. Its answer belongs
   * to the account that left, so it is dropped and the screen starts over.
   */
  | { type: 'abandoned'; action: MoonBoardImportAction }
  /** The climber typed in the login form. */
  | { type: 'edited' }
  /** The wait a rate limit asked for has passed. */
  | { type: 'retry-elapsed' };

function waitSecondsOf(failure: MoonBoardImportFailure): number | null {
  return failure.kind === 'rate-limited' || failure.kind === 'moonboard-unavailable' ? failure.retryAfterSeconds : null;
}

/**
 * The backend checks one MoonBoard login per climber per minute. After a wrong
 * one, Connect waits that long, so a quick retype is not answered "Too many tries".
 */
export const WRONG_LOGIN_WAIT_SECONDS = 60;

function connectWaitSecondsOf(failure: MoonBoardImportFailure): number | null {
  return failure.kind === 'wrong-login' ? WRONG_LOGIN_WAIT_SECONDS : waitSecondsOf(failure);
}

export function moonBoardImportReducer(
  state: MoonBoardImportLocalState,
  event: MoonBoardImportEvent,
): MoonBoardImportLocalState {
  switch (event.type) {
    case 'started':
      // One call at a time: a link and a request racing would leave the screen
      // showing whichever answer landed last.
      if (state.busy !== null) {
        return state;
      }
      return { ...state, busy: event.action, failure: null };
    case 'succeeded':
    case 'abandoned':
      if (state.busy !== event.action) {
        return state;
      }
      return INITIAL_MOONBOARD_IMPORT_STATE;
    case 'failed': {
      if (state.busy !== event.action) {
        return state;
      }
      const waitSeconds = connectWaitSecondsOf(event.failure);
      return {
        busy: null,
        failure: { action: event.action, failure: event.failure },
        retryAt: waitSeconds === null ? null : event.now + waitSeconds * 1000,
      };
    }
    case 'edited':
      // A new login answers "that didn't work" once the minute is up; until then
      // the message (which says to wait) stays, so a greyed-out Connect is explained.
      return state.failure?.failure.kind === 'wrong-login' && state.retryAt === null
        ? { ...state, failure: null }
        : state;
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
  if (state.busy !== null) {
    return false;
  }
  if (state.retryAt !== null && now < state.retryAt) {
    return false;
  }
  return form.username.trim().length > 0 && form.password.length > 0;
}

/** Whole minutes to wait, at least 1, for the "Try again in N minutes" copy. */
export function retryMinutesFor(failure: MoonBoardImportFailure): number | null {
  const waitSeconds = waitSecondsOf(failure);
  return waitSeconds === null ? null : Math.max(1, Math.ceil(waitSeconds / 60));
}

/** What the MoonBoard card in Connected apps offers while `moonboard-logbook-import` is on for the climber. */
export type MoonBoardCardMode = {
  /** The pill and the button into the import screen. */
  showEntry: boolean;
  /** "Request your data" (the email to Moon Climbing) and its copy give way to the import. */
  replaceEmail: boolean;
};

/**
 * The email stays until the backend says the import is open, so a climber whose
 * app flag is on ahead of the backend keeps a working way to get their data.
 * Someone who linked or asked already can always reach the screen to see or
 * remove their link.
 */
export function moonBoardCardMode(flagOn: boolean, status: MoonBoardImportStatus | undefined): MoonBoardCardMode {
  if (!flagOn || status === undefined) {
    return { showEntry: false, replaceEmail: false };
  }
  return {
    showEntry: status.importOpen || status.linked || status.import !== null,
    replaceEmail: status.importOpen,
  };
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
  // Done, with or without a saved login: the server deletes it once the copy finishes.
  if (state === 'complete') {
    return { pill: { key: 'copied', tone: 'positive' }, button: 'manage' };
  }
  if (!status?.linked) {
    return { pill: null, button: 'start' };
  }
  switch (state) {
    case 'pending':
    case 'running':
    case 'retryable':
      return { pill: { key: 'copying', tone: 'neutral' }, button: 'progress' };
    case 'needs-attention':
      return { pill: { key: 'stopped', tone: 'warning' }, button: 'request' };
    default:
      return { pill: { key: 'connected', tone: 'positive' }, button: 'request' };
  }
}
