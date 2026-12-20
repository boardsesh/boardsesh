// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real settings store over an in-memory MMKV, read back the way a
// relaunch would read it.
const mockStorage = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
    remove: (key: string) => mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  }),
}));
const trackMock = vi.hoisted(() => vi.fn());
vi.mock('../../analytics', () => ({ track: trackMock }));

import { getSetting, resetAllSettings, setSetting } from '../../../settings/hooks';
import {
  PUBLISH_NUDGE_ACCOUNT_LIMIT,
  PUBLISH_NUDGE_MIN_CLIMBS,
  PUBLISH_NUDGE_PLAYLIST_LIMIT,
  canOfferPublishNudge,
  isPublishNudgePlaylist,
  markPublishNudgeShown,
  readPublishNudgeAccount,
  recordPublishNudgeNotNow,
  trackPublishNudgeDismissed,
  trackPublishNudgeShown,
} from '../playlist-publish-nudge';

const privatePlaylist = { uuid: 'p-1', boardType: 'kilter', isPublic: false, climbCount: 8 };

beforeEach(() => {
  resetAllSettings();
  mockStorage.clear();
  trackMock.mockClear();
});

describe('isPublishNudgePlaylist', () => {
  it('asks the owner about a private playlist from 8 climbs', () => {
    expect(PUBLISH_NUDGE_MIN_CLIMBS).toBe(8);
    expect(isPublishNudgePlaylist(privatePlaylist, true)).toBe(true);
    expect(isPublishNudgePlaylist({ ...privatePlaylist, climbCount: 7 }, true)).toBe(false);
    expect(isPublishNudgePlaylist({ ...privatePlaylist, climbCount: 120 }, true)).toBe(true);
  });

  it('never asks anyone but the owner, nor about a public playlist', () => {
    expect(isPublishNudgePlaylist(privatePlaylist, false)).toBe(false);
    expect(isPublishNudgePlaylist({ ...privatePlaylist, isPublic: true }, true)).toBe(false);
  });

  it('never asks about a Spraywall playlist', () => {
    expect(isPublishNudgePlaylist({ ...privatePlaylist, boardType: 'spray' }, true)).toBe(false);
  });
});

describe('once per playlist', () => {
  it('offers a playlist until the card has shown on it', () => {
    expect(canOfferPublishNudge(readPublishNudgeAccount('u-1'), 'p-1')).toBe(true);
    markPublishNudgeShown('u-1', 'p-1');
    expect(canOfferPublishNudge(readPublishNudgeAccount('u-1'), 'p-1')).toBe(false);
    expect(canOfferPublishNudge(readPublishNudgeAccount('u-1'), 'p-2')).toBe(true);
  });

  it('keeps each account to itself', () => {
    markPublishNudgeShown('u-1', 'p-1');
    expect(canOfferPublishNudge(readPublishNudgeAccount('u-2'), 'p-1')).toBe(true);
  });

  it('survives a relaunch', () => {
    markPublishNudgeShown('u-1', 'p-1');
    // A fresh read of the stored JSON, as the next launch does.
    expect(JSON.parse(mockStorage.get('playlistPublishNudgeV1') ?? 'null')).toEqual({
      accounts: [{ userId: 'u-1', shownPlaylistUuids: ['p-1'], notNowCount: 0 }],
    });
  });

  it('remembers a capped number of playlists and accounts, newest last', () => {
    for (let index = 0; index < PUBLISH_NUDGE_PLAYLIST_LIMIT + 5; index += 1) {
      markPublishNudgeShown('u-1', `p-${index}`);
    }
    const account = readPublishNudgeAccount('u-1');
    expect(account?.shownPlaylistUuids).toHaveLength(PUBLISH_NUDGE_PLAYLIST_LIMIT);
    expect(account?.shownPlaylistUuids.at(-1)).toBe(`p-${PUBLISH_NUDGE_PLAYLIST_LIMIT + 4}`);

    for (let index = 0; index < PUBLISH_NUDGE_ACCOUNT_LIMIT + 3; index += 1) {
      markPublishNudgeShown(`u-${index}`, 'p-1');
    }
    expect(getSetting('playlistPublishNudgeV1')?.accounts).toHaveLength(PUBLISH_NUDGE_ACCOUNT_LIMIT);
  });
});

describe('two Not now taps', () => {
  it('stop the card on every playlist for that account', () => {
    markPublishNudgeShown('u-1', 'p-1');
    expect(recordPublishNudgeNotNow('u-1')).toBe(1);
    expect(canOfferPublishNudge(readPublishNudgeAccount('u-1'), 'p-2')).toBe(true);

    markPublishNudgeShown('u-1', 'p-2');
    expect(recordPublishNudgeNotNow('u-1')).toBe(2);
    expect(canOfferPublishNudge(readPublishNudgeAccount('u-1'), 'p-3')).toBe(false);
    // Another account on the same phone is still asked.
    expect(canOfferPublishNudge(readPublishNudgeAccount('u-2'), 'p-3')).toBe(true);
  });
});

describe('a damaged record', () => {
  it('reads as never asked rather than throwing', () => {
    setSetting('playlistPublishNudgeV1', {
      accounts: [{ userId: 'u-1', shownPlaylistUuids: 'p-1', notNowCount: 'two' }],
    } as unknown as never);
    expect(readPublishNudgeAccount('u-1')).toBeNull();
    expect(canOfferPublishNudge(readPublishNudgeAccount('u-1'), 'p-1')).toBe(true);
  });
});

describe('events', () => {
  it('sends the board and the count with each', () => {
    trackPublishNudgeShown('kilter', 12);
    trackPublishNudgeDismissed('kilter', 2);
    expect(trackMock).toHaveBeenNthCalledWith(1, 'Playlist Publish Nudge Shown', {
      climbCount: 12,
      boardType: 'kilter',
    });
    expect(trackMock).toHaveBeenNthCalledWith(2, 'Playlist Publish Nudge Dismissed', {
      notNowCount: 2,
      boardType: 'kilter',
    });
  });
});
