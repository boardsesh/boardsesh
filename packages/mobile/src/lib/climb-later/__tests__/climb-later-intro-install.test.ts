import { beforeEach, describe, expect, it, vi } from 'vitest';

// The phone: its two stores, and what an earlier version of the app left in them.
const phone = vi.hoisted(() => ({
  secure: new Map<string, unknown>(),
  asyncStorage: new Map<string, unknown>(),
  secureFails: false,
  asyncStorageFails: false,
  userId: undefined as string | undefined,
  board: null as object | null,
  now: 1_000,
}));

const answer = vi.hoisted(() => (store: Map<string, unknown>, fails: () => boolean) => ({
  get: async (key: string) => {
    if (fails()) {
      throw new Error('locked');
    }
    return store.get(key) ?? null;
  },
  set: async (key: string, stored: unknown) => {
    if (fails()) {
      throw new Error('locked');
    }
    store.set(key, structuredClone(stored));
  },
  remove: async (key: string) => void store.delete(key),
}));

vi.mock('../../preferences/secure-store-adapter', () => ({
  secureStorePreferences: answer(phone.secure, () => phone.secureFails),
}));
vi.mock('../../preference-store', () => {
  const store = answer(phone.asyncStorage, () => phone.asyncStorageFails);
  return { getPreference: store.get, setPreference: store.set, removePreference: store.remove };
});
vi.mock('../../local-user-id', () => ({ readLocalUserId: async () => phone.userId }));
vi.mock('../../active-board-store', () => ({ getStoredActiveBoard: async () => phone.board }));
vi.mock('../../clock', () => ({ nowMs: () => phone.now }));
const reportError = vi.hoisted(() => vi.fn());
vi.mock('../../error-reporting', () => ({ reportError }));

import {
  CLIMB_LATER_INTRO_SEEN_LIMIT,
  loadClimbLaterIntroInstall,
  markClimbLaterIntroSeen,
  readClimbLaterIntroInstall,
  resetClimbLaterIntroInstallForTests,
} from '../climb-later-intro-install';

const launch = () => {
  resetClimbLaterIntroInstallForTests();
  return loadClimbLaterIntroInstall();
};

beforeEach(() => {
  phone.secure.clear();
  phone.asyncStorage.clear();
  phone.secureFails = false;
  phone.asyncStorageFails = false;
  phone.userId = undefined;
  phone.board = null;
  phone.now = 1_000;
  reportError.mockClear();
});

describe('whether the app was here before', () => {
  it('says no on a new install, and keeps saying it once the climber signed in and picked a board', async () => {
    expect(await launch()).toEqual({ hadApp: false, at: 1_000, userId: null, seenBy: [] });
    phone.userId = 'ana';
    phone.board = { uuid: 'board-1' };
    phone.secure.set('onboarding_seen', true);
    phone.now = 9_000;
    expect(await launch()).toMatchObject({ hadApp: false, at: 1_000 });
  });

  it.each([
    ['a signed-in account', () => (phone.userId = 'ana')],
    ['a finished first run, signed out since', () => phone.secure.set('onboarding_seen', true)],
    ['a board, signed out', () => (phone.board = { uuid: 'board-1' })],
  ])('says yes when an earlier version left %s', async (_trace, leave) => {
    leave();
    expect(await launch()).toMatchObject({ hadApp: true, userId: phone.userId ?? null });
  });

  it('keeps a new install new through a reinstall that brings one of the two stores back', async () => {
    await launch();
    phone.userId = 'ana';
    // iPhone: the keychain stays, AsyncStorage goes.
    phone.asyncStorage.clear();
    expect(await launch()).toMatchObject({ hadApp: false });
    // Android: the backup brings AsyncStorage back, SecureStore goes.
    phone.asyncStorage.set('climb_later_intro', phone.secure.get('climb_later_intro'));
    phone.secure.clear();
    phone.board = { uuid: 'board-1' };
    expect(await launch()).toMatchObject({ hadApp: false });
  });

  it.each(['secureFails', 'asyncStorageFails'] as const)(
    'decides nothing when a store does not answer (%s)',
    async (store) => {
      phone.userId = 'ana';
      phone[store] = true;
      expect(await launch()).toBeNull();
      expect(phone.secure.has('climb_later_intro')).toBe(false);
      expect(phone.asyncStorage.has('climb_later_intro')).toBe(false);
      phone[store] = false;
      expect(await launch()).toMatchObject({ hadApp: true });
    },
  );

  it('goes by the copy it can read when the other store does not answer', async () => {
    phone.userId = 'ana';
    await launch();
    phone.asyncStorageFails = true;
    expect(await launch()).toMatchObject({ hadApp: true, userId: 'ana' });
  });
});

describe('who has seen it', () => {
  it('holds each account, at once and on the next launch', async () => {
    phone.userId = 'ana';
    await launch();
    markClimbLaterIntroSeen('ana');
    markClimbLaterIntroSeen('ana');
    markClimbLaterIntroSeen('ben');
    expect(readClimbLaterIntroInstall()?.seenBy).toEqual(['ana', 'ben']);
    expect((await launch())?.seenBy).toEqual(['ana', 'ben']);
  });

  it('is not lost with one of the stores', async () => {
    phone.userId = 'ana';
    await launch();
    phone.secureFails = true;
    markClimbLaterIntroSeen('ana');
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1));
    phone.secureFails = false;
    expect((await launch())?.seenBy).toEqual(['ana']);
  });

  it('keeps the newest accounts', async () => {
    phone.userId = 'ana';
    await launch();
    for (let index = 0; index <= CLIMB_LATER_INTRO_SEEN_LIMIT; index += 1) {
      markClimbLaterIntroSeen(`climber-${index}`);
    }
    const seenBy = readClimbLaterIntroInstall()?.seenBy;
    expect(seenBy).toHaveLength(CLIMB_LATER_INTRO_SEEN_LIMIT);
    expect(seenBy?.[0]).toBe('climber-1');
  });
});
