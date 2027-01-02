// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Playlist } from '@boardsesh/graphql/operations/playlists';

const phone = vi.hoisted(() => ({ disk: new Map<string, string>(), recordPlaylistOpen: vi.fn() }));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => phone.disk.get(key),
    set: (key: string, saved: string) => void phone.disk.set(key, saved),
    remove: (key: string) => phone.disk.delete(key),
  }),
}));
vi.mock('../recents-store', () => ({ recordPlaylistOpen: phone.recordPlaylistOpen }));

import { forgetLastPlaylist, lastPlaylist } from '../last-playlist-memory';
import { usePlaylistOpened } from '../use-playlist-opened';

const list = (uuid: string, name = uuid, more: Partial<Playlist> = {}) =>
  ({ uuid, name, boardType: 'kilter', color: '#5B22F2', gradeSummary: null, ...more }) as Playlist;
const COVER = { coverBoardType: 'kilter', coverGradeLow: 15, coverGradeHigh: 18 };
const NO_COVER = {};
type Screen = Parameters<typeof usePlaylistOpened>[0];
const open = (screen: Partial<Screen> & Pick<Screen, 'uuid'>) =>
  renderHook((props: Screen) => usePlaylistOpened(props), {
    initialProps: { playlist: list(screen.uuid), account: 'me', cover: NO_COVER, ...screen },
  });

beforeEach(() => {
  forgetLastPlaylist();
  phone.disk.clear();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('usePlaylistOpened', () => {
  it('keeps the playlist on the phone, with all its tile draws', () => {
    open({ uuid: 'one', cover: COVER });
    expect(lastPlaylist('me')).toEqual({ uuid: 'one', name: 'one', color: '#5B22F2', cover: COVER });
    expect(JSON.parse(phone.disk.get('playlist') ?? '')).toMatchObject({ account: 'me', playlist: { uuid: 'one' } });
    expect(lastPlaylist('somebody-else')).toBeNull();
  });

  it('records one open, and follows a new name', () => {
    const screen = open({ uuid: 'one' });
    screen.rerender({ uuid: 'one', playlist: list('one', 'Slopers'), account: 'me', cover: NO_COVER });
    expect(phone.recordPlaylistOpen).toHaveBeenCalledTimes(1);
    expect(lastPlaylist('me')?.name).toBe('Slopers');
  });

  it('leaves the last one alone when a playlist under it changes', () => {
    const below = open({ uuid: 'one' });
    open({ uuid: 'two' });
    below.rerender({ uuid: 'one', playlist: list('one', 'Slopers'), account: 'me', cover: NO_COVER });
    expect(lastPlaylist('me')?.uuid).toBe('two');
  });

  it('does not bring a deleted one back', () => {
    const screen = open({ uuid: 'one' });
    forgetLastPlaylist('one');
    screen.rerender({ uuid: 'one', playlist: list('one', 'Slopers'), account: 'me', cover: NO_COVER });
    expect(lastPlaylist('me')).toBeNull();
  });

  it('forgets one the server no longer has, and only that one', () => {
    open({ uuid: 'one' });
    open({ uuid: 'two', playlist: null });
    expect(lastPlaylist('me')?.uuid).toBe('one');
    open({ uuid: 'one', playlist: null });
    expect(lastPlaylist('me')).toBeNull();
    expect(phone.disk.size).toBe(0);
  });

  it('takes one that comes back after all', () => {
    const screen = open({ uuid: 'one' });
    screen.rerender({ uuid: 'one', playlist: null, account: 'me', cover: NO_COVER });
    expect(lastPlaylist('me')).toBeNull();
    screen.rerender({ uuid: 'one', playlist: list('one'), account: 'me', cover: NO_COVER });
    expect(lastPlaylist('me')?.uuid).toBe('one');
  });

  it("keeps the grades when the phone's own copy, which has none, is opened without a signal", () => {
    open({ uuid: 'one', cover: COVER });
    open({ uuid: 'one', playlist: list('one', 'Slopers', { gradeSummary: undefined }) });
    expect(lastPlaylist('me')).toMatchObject({ name: 'Slopers', cover: COVER });
    // The server does know: its climbs have no grades any more.
    open({ uuid: 'one' });
    expect(lastPlaylist('me')?.cover).toEqual({});
  });

  it('has it from the phone at the next launch, for that account only', async () => {
    open({ uuid: 'one', cover: COVER });
    vi.resetModules();
    const nextLaunch = await import('../last-playlist-memory');
    expect(nextLaunch.lastPlaylist('somebody-else')).toBeNull();
    expect(nextLaunch.lastPlaylist('me')).toMatchObject({ uuid: 'one', cover: COVER });
  });

  it.each(['not json', '{}', '{"account":"me","playlist":{"uuid":7}}'])('starts over from %s', async (saved) => {
    phone.disk.set('playlist', saved);
    vi.resetModules();
    const nextLaunch = await import('../last-playlist-memory');
    expect(nextLaunch.lastPlaylist('me')).toBeNull();
  });

  it('keeps nothing signed out or while it loads', () => {
    open({ uuid: 'one', account: null });
    open({ uuid: 'one', playlist: undefined });
    expect(lastPlaylist('me')).toBeNull();
  });
});
