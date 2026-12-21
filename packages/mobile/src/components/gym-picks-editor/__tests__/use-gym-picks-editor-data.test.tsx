// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import type { GymPickForEditor } from '@boardsesh/graphql/operations';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { gymPicksEditorQueryKey, useSaveGymPicks } from '../use-gym-picks-editor-data';

const GYM = 'gym-1';

function pick(playlistUuid: string, position: number): GymPickForEditor {
  return {
    position,
    fitCount: 10,
    angle: 40,
    isVisibleToClimbers: true,
    shownToViewer: true,
    board: { uuid: 'tb2', name: 'TB2', boardType: 'tension', layoutId: 10, sizeId: 1, setIds: '1', angle: 40 },
    playlist: {
      uuid: playlistUuid,
      name: playlistUuid,
      boardType: 'tension',
      layoutId: 10,
      color: null,
      icon: null,
      climbCount: 10,
      gradeSummary: null,
      creator: null,
    },
  };
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function setup(initial: GymPickForEditor[]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  queryClient.setQueryData(gymPicksEditorQueryKey(GYM), initial);
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  const { result } = renderHook(() => useSaveGymPicks(GYM), { wrapper });
  const cached = () =>
    queryClient.getQueryData<GymPickForEditor[]>(gymPicksEditorQueryKey(GYM))?.map((entry) => entry.playlist.uuid);
  return { result, cached, invalidate };
}

describe('useSaveGymPicks', () => {
  beforeEach(() => {
    mocks.request.mockReset();
    mocks.showToast.mockReset();
  });

  it('shows the new order at once, sends the whole list, then keeps the server answer', async () => {
    const response = deferred<{ setGymPicks: GymPickForEditor[] }>();
    mocks.request.mockReturnValueOnce(response.promise);
    const { result, cached, invalidate } = setup([pick('intro', 0), pick('warmup', 1)]);

    act(() => result.current.mutate([pick('warmup', 0), pick('intro', 1)]));
    await waitFor(() => expect(cached()).toEqual(['warmup', 'intro']));
    expect(mocks.request.mock.calls[0][1]).toEqual({
      input: {
        gymUuid: GYM,
        picks: [
          { boardUuid: 'tb2', playlistUuid: 'warmup' },
          { boardUuid: 'tb2', playlistUuid: 'intro' },
        ],
      },
    });

    await act(async () => response.resolve({ setGymPicks: [pick('warmup', 0), pick('intro', 1), pick('server', 2)] }));
    await waitFor(() => expect(cached()).toEqual(['warmup', 'intro', 'server']));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['gymPicks', GYM] });
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('puts the last list back and says why when the save fails', async () => {
    mocks.request.mockRejectedValueOnce({ response: { errors: [{ extensions: { code: 'GYM_PICKS_CLOSED' } }] } });
    const { result, cached } = setup([pick('intro', 0), pick('warmup', 1)]);

    act(() => result.current.mutate([pick('warmup', 0)]));
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith('mobile.gymPicksEditor.errors.closed', 'error'));
    expect(cached()).toEqual(['intro', 'warmup']);
  });

  it('says to wait when the saves are rate limited', async () => {
    mocks.request.mockRejectedValueOnce({ response: { errors: [{ extensions: { code: 'RATE_LIMITED' } }] } });
    const { result } = setup([pick('intro', 0)]);

    act(() => result.current.mutate([]));
    await waitFor(() =>
      expect(mocks.showToast).toHaveBeenCalledWith('mobile.gymPicksEditor.errors.rateLimited', 'error'),
    );
  });

  it('lets the save behind a failed one decide, and says nothing when that save lands', async () => {
    const first = deferred<{ setGymPicks: GymPickForEditor[] }>();
    const second = deferred<{ setGymPicks: GymPickForEditor[] }>();
    mocks.request.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, cached } = setup([pick('a', 0), pick('b', 1)]);

    act(() => result.current.mutate([pick('b', 0), pick('a', 1)]));
    act(() => result.current.mutate([pick('b', 0)]));
    await waitFor(() => expect(cached()).toEqual(['b']));

    await act(async () => first.reject(new Error('offline')));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    // The waiting save's edit stays on screen while it runs.
    expect(cached()).toEqual(['b']);
    expect(mocks.showToast).not.toHaveBeenCalled();

    await act(async () => second.resolve({ setGymPicks: [pick('b', 0)] }));
    await waitFor(() => expect(cached()).toEqual(['b']));
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('toasts once and re-reads the server list when every queued save fails', async () => {
    const closed = { response: { errors: [{ extensions: { code: 'GYM_PICKS_CLOSED' } }] } };
    mocks.request.mockRejectedValueOnce(closed).mockRejectedValueOnce(closed);
    const { result, invalidate } = setup([pick('a', 0), pick('b', 1)]);

    act(() => result.current.mutate([pick('b', 0), pick('a', 1)]));
    act(() => result.current.mutate([pick('b', 0)]));
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledTimes(1));
    expect(mocks.showToast).toHaveBeenCalledWith('mobile.gymPicksEditor.errors.closed', 'error');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: gymPicksEditorQueryKey(GYM) });
  });

  it('runs quick edits one after another and never lets an earlier answer undo a later edit', async () => {
    const first = deferred<{ setGymPicks: GymPickForEditor[] }>();
    const second = deferred<{ setGymPicks: GymPickForEditor[] }>();
    mocks.request.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, cached } = setup([pick('a', 0), pick('b', 1), pick('c', 2)]);

    act(() => result.current.mutate([pick('b', 0), pick('a', 1), pick('c', 2)]));
    act(() => result.current.mutate([pick('b', 0), pick('c', 1), pick('a', 2)]));
    await waitFor(() => expect(cached()).toEqual(['b', 'c', 'a']));
    // The second save waits for the first.
    expect(mocks.request).toHaveBeenCalledTimes(1);

    await act(async () => first.resolve({ setGymPicks: [pick('b', 0), pick('a', 1), pick('c', 2)] }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    expect(cached()).toEqual(['b', 'c', 'a']);

    await act(async () => second.resolve({ setGymPicks: [pick('b', 0), pick('c', 1), pick('a', 2)] }));
    await waitFor(() => expect(cached()).toEqual(['b', 'c', 'a']));
  });
});
