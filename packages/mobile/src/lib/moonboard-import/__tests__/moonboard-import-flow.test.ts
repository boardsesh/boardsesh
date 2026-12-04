import { describe, expect, it } from 'vite-plus/test';
import type { MoonBoardImportState, MoonBoardImportStatus } from '../moonboard-import-api';
import {
  canConnectMoonBoard,
  INITIAL_MOONBOARD_IMPORT_STATE,
  moonBoardImportLastTryStopped,
  moonBoardImportProgressFor,
  moonBoardCardMode,
  moonBoardImportDoneLogin,
  moonBoardImportNeedsRelink,
  moonBoardImportReducer,
  moonBoardImportStepFor,
  retryMinutesFor,
  WRONG_LOGIN_WAIT_SECONDS,
  type MoonBoardImportLocalState,
} from '../moonboard-import-flow';

function linkedWith(
  status: MoonBoardImportState | null,
  reason: 'credentials_rejected' | 'credential_unreadable' | null = null,
): MoonBoardImportStatus {
  return {
    linked: true,
    importOpen: true,
    import:
      status === null
        ? null
        : { requestId: 'request-1', status, requestedAt: '2026-12-01T10:00:00.000Z', completedAt: null, reason },
  };
}

function closed(status: MoonBoardImportStatus): MoonBoardImportStatus {
  return { ...status, importOpen: false };
}

const NOW = 1_800_000_000_000;
const form = { username: 'climber', password: 'fake-password' };

describe('moonBoardImportStepFor', () => {
  it('waits for the status, and says when it could not be read', () => {
    expect(moonBoardImportStepFor(undefined, false)).toBe('loading');
    expect(moonBoardImportStepFor(undefined, true)).toBe('load-failed');
  });

  it('asks for the login while nothing is linked, even when an earlier import exists', () => {
    expect(moonBoardImportStepFor({ linked: false, importOpen: true, import: null }, false)).toBe('connect');
    expect(moonBoardImportStepFor({ ...linkedWith('cancelled'), linked: false }, false)).toBe('connect');
  });

  it('offers the import once linked, and again after a cancelled or stopped try', () => {
    expect(moonBoardImportStepFor(linkedWith(null), false)).toBe('ready');
    expect(moonBoardImportStepFor(linkedWith('cancelled'), false)).toBe('ready');
    expect(moonBoardImportStepFor(linkedWith('needs-attention'), false)).toBe('ready');
  });

  it('shows progress while the import is under way and the result once it is done', () => {
    expect(moonBoardImportStepFor(linkedWith('pending'), false)).toBe('in-progress');
    expect(moonBoardImportStepFor(linkedWith('running'), false)).toBe('in-progress');
    expect(moonBoardImportStepFor(linkedWith('retryable'), false)).toBe('in-progress');
    expect(moonBoardImportStepFor(linkedWith('complete'), false)).toBe('done');
  });

  it('says "not switched on yet" instead of a login or a request while the backend is closed', () => {
    expect(moonBoardImportStepFor({ linked: false, importOpen: false, import: null }, false)).toBe('closed');
    expect(moonBoardImportStepFor(closed(linkedWith(null)), false)).toBe('closed');
    expect(moonBoardImportStepFor(closed(linkedWith('needs-attention')), false)).toBe('closed');
    expect(moonBoardImportStepFor(closed(linkedWith('needs-attention', 'credentials_rejected')), false)).toBe('closed');
  });

  it('still shows an import under way, or done, while the backend is closed', () => {
    expect(moonBoardImportStepFor(closed(linkedWith('running')), false)).toBe('in-progress');
    expect(moonBoardImportStepFor(closed(linkedWith('complete')), false)).toBe('done');
  });

  it('shows a finished copy as done after the server deletes the saved login, never the login form', () => {
    const forgotten = { ...linkedWith('complete'), linked: false };
    expect(moonBoardImportStepFor(forgotten, false)).toBe('done');
    expect(moonBoardImportStepFor(closed(forgotten), false)).toBe('done');
    expect(moonBoardImportStepFor(forgotten, true)).toBe('done');
  });

  it('asks for the login again when the last import stopped on the saved login', () => {
    for (const reason of ['credentials_rejected', 'credential_unreadable'] as const) {
      expect(moonBoardImportStepFor(linkedWith('needs-attention', reason), false)).toBe('relink');
      expect(moonBoardImportStepFor({ ...linkedWith('needs-attention', reason), linked: false }, false)).toBe('relink');
      expect(moonBoardImportNeedsRelink(linkedWith('needs-attention', reason))).toBe(true);
    }
    // A stop with no reason is the ordinary "try again".
    expect(moonBoardImportNeedsRelink(linkedWith('needs-attention'))).toBe(false);
  });

  it('keeps showing the last good status through a failed refetch', () => {
    expect(moonBoardImportStepFor(linkedWith('running'), true)).toBe('in-progress');
  });
});

describe('moonBoardImportDoneLogin', () => {
  it('says the password was deleted only once the server reports the login gone', () => {
    expect(moonBoardImportDoneLogin(false)).toBe('deleted');
    // A backend without the cleanup yet, or a login saved after the request: still stored.
    expect(moonBoardImportDoneLogin(true)).toBe('unlink');
  });
});

describe('progress lines', () => {
  it('names what an import under way is doing', () => {
    expect(moonBoardImportProgressFor(linkedWith('pending'))).toBe('queued');
    expect(moonBoardImportProgressFor(linkedWith('running'))).toBe('copying');
    expect(moonBoardImportProgressFor(linkedWith('retryable'))).toBe('retrying');
    expect(moonBoardImportProgressFor(linkedWith('complete'))).toBeNull();
    expect(moonBoardImportProgressFor(undefined)).toBeNull();
  });

  it('says to try again only after a stopped try on a linked account', () => {
    expect(moonBoardImportLastTryStopped(linkedWith('needs-attention'))).toBe(true);
    expect(moonBoardImportLastTryStopped(linkedWith('cancelled'))).toBe(false);
    expect(moonBoardImportLastTryStopped({ ...linkedWith('needs-attention'), linked: false })).toBe(false);
  });
});

describe('moonBoardImportReducer', () => {
  it('links, and a second tap while linking does nothing', () => {
    const linking = moonBoardImportReducer(INITIAL_MOONBOARD_IMPORT_STATE, { type: 'started', action: 'link' });
    expect(linking.busy).toBe('link');
    expect(moonBoardImportReducer(linking, { type: 'started', action: 'request' })).toBe(linking);
    expect(moonBoardImportReducer(linking, { type: 'succeeded', action: 'link' })).toEqual(
      INITIAL_MOONBOARD_IMPORT_STATE,
    );
  });

  it('ignores an answer for a call that is not the one in flight', () => {
    const requesting = moonBoardImportReducer(INITIAL_MOONBOARD_IMPORT_STATE, { type: 'started', action: 'request' });
    expect(moonBoardImportReducer(requesting, { type: 'succeeded', action: 'link' })).toBe(requesting);
    expect(
      moonBoardImportReducer(requesting, { type: 'failed', action: 'link', failure: { kind: 'failed' }, now: NOW }),
    ).toBe(requesting);
  });

  it('starts over when the call in flight answers for an account that left', () => {
    const unlinking = moonBoardImportReducer(INITIAL_MOONBOARD_IMPORT_STATE, { type: 'started', action: 'unlink' });
    expect(moonBoardImportReducer(unlinking, { type: 'abandoned', action: 'link' })).toBe(unlinking);
    expect(moonBoardImportReducer(unlinking, { type: 'abandoned', action: 'unlink' })).toEqual(
      INITIAL_MOONBOARD_IMPORT_STATE,
    );
  });

  it('holds Connect for a minute after a wrong login, keeping the message until the climber edits after it', () => {
    let state = moonBoardImportReducer(INITIAL_MOONBOARD_IMPORT_STATE, { type: 'started', action: 'link' });
    state = moonBoardImportReducer(state, {
      type: 'failed',
      action: 'link',
      failure: { kind: 'wrong-login' },
      now: NOW,
    });
    expect(WRONG_LOGIN_WAIT_SECONDS).toBe(60);
    expect(state).toEqual({
      busy: null,
      failure: { action: 'link', failure: { kind: 'wrong-login' } },
      retryAt: NOW + 60_000,
    });
    // The backend checks one login a minute: a quick retype would get "Too many tries".
    expect(canConnectMoonBoard(state, form, NOW + 59_999)).toBe(false);
    // Typing during the minute keeps the message, which says to wait.
    expect(moonBoardImportReducer(state, { type: 'edited' })).toBe(state);

    const elapsed = moonBoardImportReducer(state, { type: 'retry-elapsed' });
    expect(elapsed.retryAt).toBeNull();
    expect(elapsed.failure).toEqual(state.failure);
    expect(canConnectMoonBoard(elapsed, form, NOW + 60_000)).toBe(true);
    expect(moonBoardImportReducer(elapsed, { type: 'edited' }).failure).toBeNull();
  });

  it('holds Connect for the wait a rate limit asks for, and editing does not lift it', () => {
    let state = moonBoardImportReducer(INITIAL_MOONBOARD_IMPORT_STATE, { type: 'started', action: 'link' });
    state = moonBoardImportReducer(state, {
      type: 'failed',
      action: 'link',
      failure: { kind: 'rate-limited', retryAfterSeconds: 90 },
      now: NOW,
    });
    expect(state.retryAt).toBe(NOW + 90_000);
    expect(canConnectMoonBoard(state, form, NOW + 89_999)).toBe(false);
    expect(moonBoardImportReducer(state, { type: 'edited' })).toBe(state);
    expect(canConnectMoonBoard(state, form, NOW + 90_000)).toBe(true);

    const elapsed = moonBoardImportReducer(state, { type: 'retry-elapsed' });
    expect(elapsed).toEqual(INITIAL_MOONBOARD_IMPORT_STATE);
  });

  it('holds Connect while MoonBoard is unreachable too', () => {
    let state = moonBoardImportReducer(INITIAL_MOONBOARD_IMPORT_STATE, { type: 'started', action: 'link' });
    state = moonBoardImportReducer(state, {
      type: 'failed',
      action: 'link',
      failure: { kind: 'moonboard-unavailable', retryAfterSeconds: 60 },
      now: NOW,
    });
    expect(canConnectMoonBoard(state, form, NOW + 1_000)).toBe(false);
  });

  it('keeps a failure that asks for no wait when the wait timer fires', () => {
    const state: MoonBoardImportLocalState = {
      busy: null,
      failure: { action: 'request', failure: { kind: 'not-open' } },
      retryAt: null,
    };
    expect(moonBoardImportReducer(state, { type: 'retry-elapsed' }).failure).toEqual(state.failure);
  });

  it('clears the last failure when a new call starts', () => {
    const state: MoonBoardImportLocalState = {
      busy: null,
      failure: { action: 'request', failure: { kind: 'network' } },
      retryAt: null,
    };
    expect(moonBoardImportReducer(state, { type: 'started', action: 'request' }).failure).toBeNull();
  });
});

describe('canConnectMoonBoard', () => {
  it('needs a login and a password, and no call in flight', () => {
    expect(canConnectMoonBoard(INITIAL_MOONBOARD_IMPORT_STATE, form, NOW)).toBe(true);
    expect(canConnectMoonBoard(INITIAL_MOONBOARD_IMPORT_STATE, { ...form, username: '   ' }, NOW)).toBe(false);
    expect(canConnectMoonBoard(INITIAL_MOONBOARD_IMPORT_STATE, { ...form, password: '' }, NOW)).toBe(false);
    expect(canConnectMoonBoard({ ...INITIAL_MOONBOARD_IMPORT_STATE, busy: 'link' }, form, NOW)).toBe(false);
  });
});

describe('moonBoardCardMode', () => {
  it('keeps the email until the backend says the import is open', () => {
    expect(moonBoardCardMode(true, undefined)).toEqual({ showEntry: false, replaceEmail: false });
    expect(moonBoardCardMode(true, { linked: false, importOpen: false, import: null })).toEqual({
      showEntry: false,
      replaceEmail: false,
    });
    expect(moonBoardCardMode(true, { linked: false, importOpen: true, import: null })).toEqual({
      showEntry: true,
      replaceEmail: true,
    });
  });

  it('lets a climber who linked or asked reach their link while the backend is closed', () => {
    expect(moonBoardCardMode(true, closed(linkedWith(null)))).toEqual({ showEntry: true, replaceEmail: false });
    expect(moonBoardCardMode(true, { ...closed(linkedWith('complete')), linked: false })).toEqual({
      showEntry: true,
      replaceEmail: false,
    });
  });

  it('changes nothing while the flag is off', () => {
    expect(moonBoardCardMode(false, linkedWith(null))).toEqual({ showEntry: false, replaceEmail: false });
  });
});

describe('retryMinutesFor', () => {
  it('rounds the wait up to whole minutes, at least one', () => {
    expect(retryMinutesFor({ kind: 'rate-limited', retryAfterSeconds: 1 })).toBe(1);
    expect(retryMinutesFor({ kind: 'rate-limited', retryAfterSeconds: 61 })).toBe(2);
    expect(retryMinutesFor({ kind: 'moonboard-unavailable', retryAfterSeconds: 60 })).toBe(1);
    expect(retryMinutesFor({ kind: 'wrong-login' })).toBeNull();
  });
});
