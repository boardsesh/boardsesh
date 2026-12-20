// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SIMILAR_CLIMBS_QUERY } from '@boardsesh/graphql/operations';
import type { Climb } from '@boardsesh/shared-schema';
import { useSharedClimbSuggestions } from '../use-shared-climb-suggestions';

const state = vi.hoisted(() => ({
  localRequest: vi.fn(),
  isLocal: false,
  downloadedLoading: false,
  offline: false,
}));
vi.mock('../../client', () => ({ getGraphQLHttpUrl: () => 'https://example.test/graphql' }));
vi.mock('../../request-gate', () => ({
  createGraphQLRequestGate: ({ fetch }: { fetch: typeof globalThis.fetch }) => fetch,
  INTERACTIVE_GRAPHQL_REQUEST_TIMEOUT_MS: 20000,
}));
vi.mock('../../offline-request', () => ({ offlineAwareRequest: state.localRequest }));
vi.mock('../../../offline/use-catalog-query-source', () => ({ useCatalogDownloadState: () => state }));
vi.mock('../../../../hooks/use-is-offline', () => ({ useIsOffline: () => state.offline }));

const activeBoard = { boardName: 'kilter', layoutId: 8, sizeId: 7, setIds: '1', angle: 40 };
const source: Climb = {
  uuid: 'tall',
  name: 'Found In Ikea',
  setter_username: 'setter',
  boardType: 'kilter',
  layoutId: 8,
  frames: 'p1r12p2r13p3r14',
  compatibleSizeIds: [10],
  angle: 35,
  difficulty: '',
  difficulty_error: '',
  quality_average: '',
  ascensionist_count: 0,
  benchmark_difficulty: null,
  stars: 0,
};
const scope = { boardType: 'kilter', layoutId: 8, sizeId: 7, angle: 40 };
const request = vi.fn<typeof fetch>();

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  state.isLocal = false;
  state.downloadedLoading = false;
  state.offline = false;
  state.localRequest.mockResolvedValue({ similarClimbs: [{ uuid: 'local' }] });
  request.mockImplementation(async () => Response.json({ data: { similarClimbs: [{ uuid: 'public' }] } }));
  vi.stubGlobal('fetch', request);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('shared climb alternatives', () => {
  it.each([true, false])(
    'uses the active download and the missing original’s frames (offline: %s)',
    async (offline) => {
      state.isLocal = true;
      state.offline = offline;
      const { result } = renderHook(() => useSharedClimbSuggestions(source, activeBoard), { wrapper });
      await waitFor(() => expect(result.current).toEqual([{ uuid: 'local' }]));
      expect(state.localRequest).toHaveBeenCalledWith(SIMILAR_CLIMBS_QUERY, {
        input: { ...scope, frames: source.frames, excludeClimbUuid: source.uuid, limit: 100 },
      });
      expect(request).not.toHaveBeenCalled();
    },
  );

  it('waits for download state before requesting just a public UUID at the active angle', async () => {
    state.downloadedLoading = true;
    const { result, rerender } = renderHook(() => useSharedClimbSuggestions(source, activeBoard), { wrapper });
    expect(request).not.toHaveBeenCalled();
    state.downloadedLoading = false;
    rerender();
    await waitFor(() => expect(result.current).toEqual([{ uuid: 'public' }]));
    expect(request).toHaveBeenCalledTimes(1);
    const [url, options] = request.mock.calls[0];
    expect(url instanceof URL ? url.href : url).toBe('https://example.test/graphql');
    expect(options?.credentials).toBe('omit');
    expect(new Headers(options?.headers).has('authorization')).toBe(false);
    if (typeof options?.body !== 'string') {
      throw new Error('Expected a JSON request body');
    }
    expect(JSON.parse(options.body).variables).toEqual({
      input: { ...scope, climbUuid: source.uuid, limit: 25 },
    });
    expect(state.localRequest).not.toHaveBeenCalled();
  });

  it('hides suggestions on failure and never uploads the frames as a fallback', async () => {
    state.isLocal = true;
    state.localRequest.mockRejectedValueOnce(new Error('index unavailable'));
    const { result } = renderHook(() => useSharedClimbSuggestions(source, activeBoard), { wrapper });
    await waitFor(() => expect(state.localRequest).toHaveBeenCalledTimes(1));
    expect(result.current).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it('does not query a missing download offline', () => {
    state.offline = true;
    renderHook(() => useSharedClimbSuggestions(source, activeBoard), { wrapper });
    expect(state.localRequest).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { boardType: 'tension' },
    { layoutId: 99 },
    { is_hidden: true },
    { is_draft: true },
    { localWritePending: true },
    { framesCount: 2 },
  ])('skips incompatible or private source %o', (overrides) => {
    renderHook(() => useSharedClimbSuggestions({ ...source, ...overrides }, activeBoard), { wrapper });
    expect(state.localRequest).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it.each(['spray', 'woods'])('does not compare unrelated placements on %s', (boardName) => {
    renderHook(() => useSharedClimbSuggestions({ ...source, boardType: boardName }, { ...activeBoard, boardName }), {
      wrapper,
    });
    expect(state.localRequest).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });
});
