// @vitest-environment jsdom
//
// The one-time "Share it?" card (#8387): the en-US copy, once per playlist,
// two Not now taps across playlists stop it, Make public goes through the
// shared make-public write, and the events.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import playlistsCatalog from '@boardsesh/i18n/locales/en-US/playlists.json';

type Children = { children?: ReactNode };

const mockStorage = vi.hoisted(() => new Map<string, string>());
const trackMock = vi.hoisted(() => vi.fn());
const makePublic = vi.hoisted(() => ({ fn: vi.fn(), playlist: undefined as unknown }));
const connectivity = vi.hoisted(() => ({ offline: false }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  useWindowDimensions: () => ({ width: 393, height: 852, scale: 3, fontScale: 1 }),
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
    remove: (key: string) => mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, string | number>) => {
      const value = key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
          playlistsCatalog,
        );
      if (typeof value !== 'string') {
        return key;
      }
      return value.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options?.[name] ?? ''));
    },
  }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../Card', () => ({ Card: ({ children }: Children) => createElement('section', null, children) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) =>
    createElement('button', { type: 'button', onClick: onPress, disabled }, title),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#666' } }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16 } }));
vi.mock('../../../lib/analytics', () => ({ track: trackMock }));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  selectEffectiveOffline: () => connectivity.offline,
  useConnectivityField: () => connectivity.offline,
}));
vi.mock('../../../lib/playlists/use-make-playlist-public', () => ({
  useMakePlaylistPublic: (playlist: unknown) => {
    makePublic.playlist = playlist;
    return makePublic.fn;
  },
}));

import { resetAllSettings } from '../../../settings/hooks';
import { PlaylistPublishNudgeCard, type PlaylistPublishNudgeCardProps } from '../PlaylistPublishNudgeCard';

const TITLE = 'Share Tuesday power with climbers on your board?';

function playlist(overrides: Partial<NonNullable<PlaylistPublishNudgeCardProps['playlist']>> = {}) {
  return { uuid: 'p-1', name: 'Tuesday power', boardType: 'kilter', isPublic: false, climbCount: 8, ...overrides };
}

function renderCard(props: Partial<PlaylistPublishNudgeCardProps> = {}) {
  return render(<PlaylistPublishNudgeCard playlist={playlist()} isOwner userId="u-1" {...props} />);
}

beforeEach(() => {
  mockStorage.clear();
  resetAllSettings();
  trackMock.mockClear();
  makePublic.fn.mockReset();
  connectivity.offline = false;
  makePublic.fn.mockResolvedValue(true);
});
afterEach(cleanup);

describe('who is asked', () => {
  it("shows on the owner's private playlist from 8 climbs, with the shipped copy", async () => {
    renderCard();
    expect(await screen.findByText(TITLE)).toBeTruthy();
    expect(screen.getByText('It shows in Discover. Turn it off any time.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make public' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
    expect(trackMock).toHaveBeenCalledWith('Playlist Publish Nudge Shown', { climbCount: 8, boardType: 'kilter' });
  });

  it.each([
    ['7 climbs', { playlist: playlist({ climbCount: 7 }) }],
    ['a public playlist', { playlist: playlist({ isPublic: true }) }],
    ['a Spraywall playlist', { playlist: playlist({ boardType: 'spray' }) }],
    ["someone else's playlist", { isOwner: false }],
    ['signed out', { userId: null }],
    ['edit mode', { hidden: true }],
    ['a loading playlist', { playlist: null }],
  ])('stays away on %s', async (_label, props) => {
    const { container } = renderCard(props);
    await act(async () => {});
    expect(container.innerHTML).toBe('');
    expect(trackMock).not.toHaveBeenCalled();
    expect(mockStorage.has('playlistPublishNudgeV1')).toBe(false);
  });
});

describe('offline', () => {
  it('waits for a connection instead of spending the one-time ask on a card that can only fail', async () => {
    connectivity.offline = true;
    const view = renderCard();
    await act(async () => {});
    expect(view.container.innerHTML).toBe('');
    expect(trackMock).not.toHaveBeenCalled();
    expect(mockStorage.has('playlistPublishNudgeV1')).toBe(false);

    connectivity.offline = false;
    view.rerender(<PlaylistPublishNudgeCard playlist={playlist()} isOwner userId="u-1" />);
    expect(await screen.findByText(TITLE)).toBeTruthy();
  });
});

describe('once per playlist', () => {
  it('counts as asked as soon as it shows, so the next visit does not ask again', async () => {
    const first = renderCard();
    await screen.findByText(TITLE);
    first.unmount();

    const { container } = renderCard();
    await act(async () => {});
    expect(container.innerHTML).toBe('');
    // Another playlist is still asked.
    cleanup();
    renderCard({ playlist: playlist({ uuid: 'p-2', name: 'Crimp ladder' }) });
    expect(await screen.findByText('Share Crimp ladder with climbers on your board?')).toBeTruthy();
  });

  it('stays up for this visit after recording it', async () => {
    const view = renderCard();
    await screen.findByText(TITLE);
    view.rerender(<PlaylistPublishNudgeCard playlist={playlist({ climbCount: 9 })} isOwner userId="u-1" />);
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(trackMock).toHaveBeenCalledTimes(1);
  });
});

describe('Not now', () => {
  it('hides it and, after the second on another playlist, stops it for the account', async () => {
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(trackMock).toHaveBeenCalledWith('Playlist Publish Nudge Dismissed', { notNowCount: 1, boardType: 'kilter' });
    cleanup();

    renderCard({ playlist: playlist({ uuid: 'p-2', name: 'Crimp ladder' }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(trackMock).toHaveBeenCalledWith('Playlist Publish Nudge Dismissed', { notNowCount: 2, boardType: 'kilter' });
    cleanup();

    trackMock.mockClear();
    const { container } = renderCard({ playlist: playlist({ uuid: 'p-3', name: 'Board day' }) });
    await act(async () => {});
    expect(container.innerHTML).toBe('');
    expect(trackMock).not.toHaveBeenCalled();

    // A second account on the same phone is still asked.
    cleanup();
    renderCard({ playlist: playlist({ uuid: 'p-3', name: 'Board day' }), userId: 'u-2' });
    expect(await screen.findByText('Share Board day with climbers on your board?')).toBeTruthy();
  });
});

describe('Make public', () => {
  it('goes through the shared make-public write with the nudge source', async () => {
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Make public' }));
    await waitFor(() => expect(makePublic.fn).toHaveBeenCalledWith('nudge'));
    await waitFor(() => expect(screen.queryByText(TITLE)).toBeNull());
    expect(makePublic.playlist).toEqual(playlist());
    expect(trackMock).not.toHaveBeenCalledWith('Playlist Publish Nudge Dismissed', expect.anything());
  });

  it('stays up when the owner backs out or the write fails, so they can still answer', async () => {
    makePublic.fn.mockResolvedValue(false);
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Make public' }));
    await waitFor(() => expect(makePublic.fn).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Make public' }).hasAttribute('disabled')).toBe(false),
    );
    expect(screen.getByText(TITLE)).toBeTruthy();
  });
});
