// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const activate = vi.hoisted(() => vi.fn(async () => {}));
const activationOptions = vi.hoisted(() => [] as { allClimbs: { uuid: string }[]; previewOnly?: boolean }[]);
const request = vi.hoisted(() => vi.fn());
const activeBoard = vi.hoisted(() => ({
  data: { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 } as {
    boardType: string;
    layoutId: number;
    sizeId: number;
    setIds: string;
    angle: number;
  } | null,
}));
const shared = vi.hoisted(() => ({ session: false }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
const push = vi.hoisted(() => vi.fn());

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-router', () => ({ router: { push } }));
vi.mock('../use-playlist-activation', () => ({
  usePlaylistActivation: (options: { allClimbs: { uuid: string }[]; previewOnly?: boolean }) => {
    activationOptions.push(options);
    return { activate, addToQueue: { pendingPlacement: null } };
  },
}));
vi.mock('../../graphql/offline-request', () => ({ offlineAwareRequest: request }));
vi.mock('../../graphql/use-active-board', () => ({ useActiveBoard: () => activeBoard }));
vi.mock('../../../providers/queue-provider', () => ({ useIsSharedSession: () => shared.session }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => toast }));
vi.mock('../../error-reporting', () => ({ reportHandledError: vi.fn() }));

import { usePlaylistQuickPlay } from '../use-playlist-quick-play';

const CROWD = { uuid: 'crowd', name: 'Crowd Favorites', boardType: 'kilter', layoutId: 1 };
const page = (uuids: string[]) => ({
  playlistClimbs: { climbs: uuids.map((uuid) => ({ uuid })), hasMore: true, totalCount: 50 },
});

beforeEach(() => {
  activate.mockClear();
  activationOptions.length = 0;
  request.mockReset();
  push.mockClear();
  toast.showToast.mockClear();
  activeBoard.data = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
  shared.session = false;
});

describe('usePlaylistQuickPlay', () => {
  it('fetches nothing until Play, then starts the first climb with the page as its track', async () => {
    request.mockResolvedValue(page(['first', 'second']));
    const { result } = renderHook(() => usePlaylistQuickPlay(CROWD));
    expect(result.current.canPlay).toBe(true);
    expect(request).not.toHaveBeenCalled();

    act(() => result.current.play());
    expect(result.current.pending).toBe(true);
    await waitFor(() => expect(activate).toHaveBeenCalledTimes(1));

    expect(activate).toHaveBeenCalledWith({ uuid: 'first' });
    // The activation hook held the loaded page when it started.
    expect(activationOptions.at(-1)?.allClimbs.map((climb) => climb.uuid)).toEqual(['first', 'second']);
    expect(request.mock.calls[0][1]).toEqual({
      input: {
        playlistId: 'crowd',
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        angle: 40,
        page: 0,
        pageSize: 20,
      },
    });
    await waitFor(() => expect(result.current.pending).toBe(false));
  });

  it('fetches once and starts once when Play is tapped twice in one frame', async () => {
    request.mockResolvedValue(page(['first', 'second']));
    const { result } = renderHook(() => usePlaylistQuickPlay(CROWD));
    act(() => {
      result.current.play();
      result.current.play();
    });
    await waitFor(() => expect(activate).toHaveBeenCalledTimes(1));
    expect(request).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.pending).toBe(false));
  });

  it('offers no Play for a playlist on another board, or with no board', () => {
    const other = renderHook(() => usePlaylistQuickPlay({ ...CROWD, boardType: 'tension', layoutId: 10 }));
    expect(other.result.current.canPlay).toBe(false);
    activeBoard.data = null;
    const none = renderHook(() => usePlaylistQuickPlay(CROWD));
    expect(none.result.current.canPlay).toBe(false);
  });

  it('only previews in a crew, like a row tap on the playlist screen', () => {
    shared.session = true;
    renderHook(() => usePlaylistQuickPlay(CROWD));
    expect(activationOptions.at(-1)?.previewOnly).toBe(true);
  });

  it('opens the playlist when nothing in it fits this board', async () => {
    request.mockResolvedValue(page([]));
    const { result } = renderHook(() => usePlaylistQuickPlay(CROWD));
    act(() => result.current.play());
    await waitFor(() => expect(push).toHaveBeenCalledWith('/(tabs)/discover/crowd'));
    expect(activate).not.toHaveBeenCalled();
  });

  it('says so when the first page fails', async () => {
    request.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePlaylistQuickPlay(CROWD));
    act(() => result.current.play());
    await waitFor(() => expect(toast.showToast).toHaveBeenCalledWith('library.hero.playFailed', 'error'));
    expect(activate).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.pending).toBe(false));
  });
});
