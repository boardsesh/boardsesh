// @vitest-environment jsdom
//
// The shelf over the list's real query and the code that keeps its cached pages
// in step with the saves. Only the request itself is stood in for.
import { createElement, useEffect, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { PlaylistsAdapterProvider } from '@boardsesh/playlists-react';
import type { UserBoard } from '@boardsesh/shared-schema';

vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: () => {} }) } }));
vi.mock('expo-router', () => ({
  useIsFocused: () => true,
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(() => effect(), [effect]),
}));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('react-native-mmkv', () => ({ createMMKV: vi.fn() }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../components/gym-page/gym-page-view-model', () => ({ isGymViewerResolved: () => true }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../use-is-offline', () => ({ useIsOffline: () => false }));
vi.mock('../../use-viewer-user-id', () => ({ useViewerUserId: () => 'ana' }));

const { resetClimbLaterShelfForTests } = await import('../../../lib/climb-later/climb-later-shelf-state');
const { keepClimbLaterListInStep } = await import('../../../lib/climb-later/climb-later-list-sync');
const { useClimbsClimbLater } = await import('../use-climbs-climb-later');

const kilter = { boardType: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 40 } as UserBoard;
const position = { name: '', isAtTop: () => true };
const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

type Request = (query: unknown, variables: { input: { activeAngle: number; page?: number } }) => Promise<unknown>;

const answer = (uuids: readonly string[]) => ({
  smartPlaylist: {
    climbs: uuids.map((uuid) => ({ uuid, name: uuid, frames: '', boardType: 'kilter', layoutId: 1, angle: 40 })),
    totalCount: uuids.length,
    hasMore: false,
    meta: { climbCount: uuids.length },
  },
});

async function mountWith(uuids: readonly string[], request: Request, sent: readonly string[] = []) {
  const values = new Map<string, string>();
  resetClimbLaterShelfForTests({
    getString: (key) => values.get(key),
    set: (key, value) => void (typeof value === 'string' && values.set(key, value)),
  });
  climbLaterStore.replaceAll(
    uuids.map((climbUuid) => ({
      boardType: 'kilter',
      climbUuid,
      angle: 40,
      isMirror: false,
      savedAt: yesterday,
      isSent: sent.includes(climbUuid),
    })),
    climbLaterStore.getWriteStamp(),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  stopSync = keepClimbLaterListInStep(queryClient);
  const adapter = { executeGraphQL: request };
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(PlaylistsAdapterProvider as never, { adapter, value: adapter } as never, children),
    );
  return renderHook(({ board }) => useClimbsClimbLater(board, 20, position), {
    initialProps: { board: kilter },
    wrapper,
  });
}

async function openWith(uuids: readonly string[], request: Request) {
  const view = await mountWith(uuids, request);
  await waitFor(() => expect(view.result.current.visible).toBe(true));
  act(() => view.result.current.onSeen());
  return view;
}

let stopSync = () => {};

describe('the Climb later shelf over the real list', () => {
  afterEach(() => {
    cleanup();
    stopSync();
    climbLaterStore.reset();
  });

  it('loses each climb as it is sent, and goes with the last, though the list keeps them', async () => {
    const view = await openWith(['first', 'second'], async () => answer(['first', 'second']));
    const send = (climbUuid: string) =>
      act(async () => climbLaterStore.noteTick({ boardType: 'kilter', climbUuid }, { status: 'send' }));
    await send('first');
    // The list's pages tell their readers a tick later.
    await waitFor(() => expect(view.result.current.fitting?.totalCount).toBe(1));
    expect(view.result.current).toMatchObject({ visible: true, fitting: { climbs: [{ uuid: 'second' }] } });
    await send('second');
    expect(view.result.current).toMatchObject({ visible: false, pending: false, fitting: null });
    expect(climbLaterStore.getCount()).toBe(2);
  });

  describe('with first pages that hold only climbs sent at another angle', () => {
    const sent = Array.from({ length: 10 }, (_, index) => `sent-${index}`);
    /** One climb on each page, the unsent one on `unsentPage`. */
    const paged = (unsentPage: number) =>
      vi.fn<Request>(async (_query, { input: { page = 0 } }) => {
        const { smartPlaylist } = answer([page === unsentPage ? 'unsent' : sent[page]]);
        return { smartPlaylist: { ...smartPlaylist, totalCount: 11, hasMore: page < 10 } };
      });

    it('reads on until there is one to show, and no further', async () => {
      const request = paged(2);
      const view = await mountWith([...sent, 'unsent'], request, sent);
      await waitFor(() => expect(view.result.current.visible).toBe(true));
      expect(view.result.current.fitting).toMatchObject({ climbs: [{ uuid: 'unsent' }], totalCount: 9 });
      expect(request).toHaveBeenCalledTimes(3);
    });

    it('gives up after five pages', async () => {
      const request = paged(8);
      const view = await mountWith([...sent, 'unsent'], request, sent);
      await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
      await waitFor(() => expect(view.result.current.pending).toBe(false));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(request).toHaveBeenCalledTimes(5);
      expect(view.result.current.visible).toBe(false);
    });
  });

  it('goes when the whole list is cleared', async () => {
    const view = await openWith(['first'], async () => answer(['first']));
    await act(async () => climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp()));
    expect(view.result.current).toMatchObject({ visible: false, pending: false, fitting: null });
  });

  it('draws nothing at an angle whose read fails', async () => {
    const view = await openWith(['first'], async (_query, { input }) => {
      if (input.activeAngle !== 40) {
        throw new Error('no answer');
      }
      return answer(['first']);
    });
    view.rerender({ board: { ...kilter, angle: 55 } });
    expect(view.result.current).toMatchObject({ visible: false, fitting: null });
    await waitFor(() => expect(view.result.current.pending).toBe(false));
    expect(view.result.current).toMatchObject({ visible: false, fitting: null });
  });
});
