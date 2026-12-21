// @vitest-environment jsdom

import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import { revokeWebPrivacySnapshots } from '@/app/lib/privacy-client';
import { BOARD_TYPES } from '../../utils/profile-constants';
import { useProfileData } from '../use-profile-data';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/app/components/providers/session-provider', () => ({ useBrowserSession: () => ({ data: null }) }));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: undefined }) }));
vi.mock('@/app/hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('@/app/components/providers/snackbar-provider', () => ({ useSnackbar: () => ({ showMessage: vi.fn() }) }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request }) }));

const privateProfile = {
  id: 'climber',
  email: undefined,
  name: 'Climber',
  image: null,
  profile: null,
  followerCount: 0,
  followingCount: 0,
  isFollowedByMe: false,
  isPrivate: true,
  canViewActivity: false,
};

type ProfileSeed = NonNullable<Parameters<typeof useProfileData>[1]>;

const allowedProfile = { ...privateProfile, canViewActivity: true, isFollowedByMe: true };
const allowedSeed = {
  initialProfile: allowedProfile,
  initialProfileStats: {
    totalDistinctClimbs: 1,
    layoutStats: [{ layoutKey: 'kilter-1', boardType: 'kilter', layoutId: 1, distinctClimbCount: 1, gradeCounts: [] }],
  },
  initialPercentile: { percentile: 90, totalDistinctClimbs: 1, totalActiveUsers: 100 },
  initialAllBoardsTicks: {
    kilter: [
      {
        climbUuid: 'previously-visible',
        boardType: 'kilter',
        climbed_at: '2026-01-01T12:00:00Z',
        difficulty: 22,
        angle: 40,
        tries: 1,
        layoutId: 1,
        status: 'send',
      },
    ],
  },
} satisfies ProfileSeed;
const deniedSeed = { initialProfile: privateProfile };

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(privateProfile)),
  );
  request.mockReset();
  request.mockResolvedValue({
    userProfileStats: { totalDistinctClimbs: 0, layoutStats: [] },
    userClimbPercentile: null,
    userTicks: [],
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function mountProfile(client: QueryClient, initialProps: ProfileSeed) {
  const renders: ReturnType<typeof useProfileData>[] = [];
  const hook = renderHook(
    (seed: ProfileSeed) => {
      const profile = useProfileData('climber', seed);
      renders.push(profile);
      return profile;
    },
    {
      initialProps,
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    },
  );
  return { ...hook, renders };
}

it('skips inaccessible activity and resumes fetching when the server grants access', async () => {
  const client = new QueryClient();
  const { rerender, result, unmount } = mountProfile(client, deniedSeed);
  try {
    expect(request).not.toHaveBeenCalled();
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.gcTime),
    ).toEqual(Array(4).fill(24 * 60 * 60 * 1000));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(allowedProfile));
    rerender(allowedSeed);
    expect(result.current.profile?.canViewActivity).toBe(false);
    expect(result.current.filteredLogbook).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(BOARD_TYPES.length + 2));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.current.profile?.canViewActivity).toBe(true);
    expect(result.current.filteredLogbook).toEqual([]);
  } finally {
    unmount();
    client.clear();
  }
});

it.each(['remount', 'server refresh'])('masks a warm overview immediately on denial via %s', async (transition) => {
  const client = new QueryClient();
  let hook = mountProfile(client, allowedSeed);
  try {
    expect(hook.result.current.filteredLogbook).toHaveLength(1);
    expect(hook.result.current.percentile?.percentile).toBe(90);
    if (transition === 'remount') {
      hook.unmount();
      hook = mountProfile(client, deniedSeed);
    } else {
      hook.renders.length = 0;
      hook.rerender(deniedSeed);
    }

    for (const render of hook.renders) {
      expect(render.profile?.canViewActivity).toBe(false);
      expect(render.allBoardsTicks).toEqual({});
      expect(render.filteredLogbook).toEqual([]);
      expect(render.layoutStats).toEqual([]);
      expect(render.statisticsSummary.totalAscents).toBe(0);
      expect(render.hardestSend).toBeNull();
      expect(render.percentile).toBeNull();
    }
    expect(request).not.toHaveBeenCalled();
    for (const key of ['userTicks', 'userProfileStats', 'userClimbPercentile']) {
      expect(client.getQueryData([key, 'climber'])).toBeUndefined();
    }

    act(() => hook.result.current.setProfile(allowedProfile));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(BOARD_TYPES.length + 2));
    expect(hook.result.current.filteredLogbook).toEqual([]);
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('leaves no detached browser timers after a denial and query client teardown', () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  try {
    const hook = mountProfile(client, allowedSeed);
    hook.rerender(deniedSeed);
    hook.unmount();
    client.clear();
    vi.advanceTimersByTime(1000);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it.each(['original', 'cloned'])('keeps revoked activity hidden when remounting the %s grant', async (seedType) => {
  const client = new QueryClient();
  let hook = mountProfile(client, allowedSeed);
  try {
    await act(() => revokeWebPrivacySnapshots(client));
    await waitFor(() => expect(hook.result.current.profile?.canViewActivity).toBe(false));
    expect(hook.result.current.filteredLogbook).toEqual([]);
    expect(hook.result.current.layoutStats).toEqual([]);
    expect(hook.result.current.percentile).toBeNull();
    hook.unmount();
    vi.mocked(fetch).mockClear();
    request.mockClear();

    hook = mountProfile(client, seedType === 'original' ? allowedSeed : structuredClone(allowedSeed));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    for (const render of hook.renders) {
      expect(render.profile?.canViewActivity).toBe(false);
      expect(render.filteredLogbook).toEqual([]);
      expect(render.layoutStats).toEqual([]);
      expect(render.percentile).toBeNull();
    }
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('keeps refreshing individually public ticks on the separate statistics page', async () => {
  const client = new QueryClient();
  client.setQueryData(['userProfile', 'climber'], privateProfile);
  const hook = mountProfile(client, { ...allowedSeed, initialProfile: undefined, initialPercentile: null });
  try {
    expect(hook.result.current.filteredLogbook).toHaveLength(1);
    await act(() => client.invalidateQueries({ queryKey: ['userTicks', 'climber'] }));
    expect(request).toHaveBeenCalledTimes(BOARD_TYPES.length);
    await waitFor(() => expect(hook.result.current.filteredLogbook).toEqual([]));
  } finally {
    hook.unmount();
    client.clear();
  }
});

it.each(['warm grant', 'stale denial'])('checks a replayed denial against a %s after a follow', async (prior) => {
  const client = new QueryClient();
  const check = Promise.withResolvers<Response>();
  client.setQueryData(
    ['userProfile', 'climber'],
    prior === 'warm grant' ? allowedProfile : structuredClone(privateProfile),
    {
      updatedAt: Date.now() - (prior === 'warm grant' ? 0 : 60_000),
    },
  );
  client.setQueryData(['userTicks', 'climber'], allowedSeed.initialAllBoardsTicks);
  vi.mocked(fetch).mockReturnValueOnce(check.promise);
  const hook = mountProfile(client, deniedSeed);
  try {
    expect(hook.result.current.profile?.canViewActivity).toBe(false);
    expect(hook.result.current.filteredLogbook).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
    check.resolve(Response.json(allowedProfile));
    await waitFor(() => expect(hook.result.current.profile?.canViewActivity).toBe(true));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(BOARD_TYPES.length + 2));
    expect(hook.result.current.filteredLogbook).toEqual([]);
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('does not repopulate revoked statistics from an old history entry', async () => {
  const client = new QueryClient();
  let hook = mountProfile(client, allowedSeed);
  try {
    await act(() => revokeWebPrivacySnapshots(client));
    await waitFor(() => expect(hook.result.current.profile?.canViewActivity).toBe(false));
    hook.unmount();
    request.mockClear();
    hook = mountProfile(client, { ...allowedSeed, initialProfile: undefined });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    for (const render of hook.renders) {
      expect(render.filteredLogbook).toEqual([]);
      expect(render.percentile).toBeNull();
      expect(render.layoutStats).toEqual([]);
    }
    expect(request).toHaveBeenCalledTimes(BOARD_TYPES.length + 2);
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('never restores follower-only activity from an old public profile after unfollowing', async () => {
  const client = new QueryClient();
  const publicProfile = { ...privateProfile, isPrivate: false, canViewActivity: true };
  const followed = { ...publicProfile, isFollowedByMe: true };
  client.setQueryData(['userProfile', 'climber'], publicProfile);
  for (const key of ['userTicks', 'userBetaLinks']) {
    client.setQueryData([key, 'climber'], []);
    client
      .getQueryCache()
      .find({ queryKey: [key, 'climber'] })
      ?.setState({ data: undefined, dataUpdatedAt: 0, status: 'pending' });
  }
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(publicProfile));
  const hook = mountProfile(client, { ...allowedSeed, initialProfile: followed });
  try {
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(fetch).toHaveBeenCalledOnce();
    expect(hook.result.current.profile?.isFollowedByMe).toBe(false);
    for (const render of hook.renders) {
      expect(render.profile?.isFollowedByMe).not.toBe(true);
      expect(render.filteredLogbook).toEqual([]);
      expect(render.canSeedActivity).toBe(false);
    }
  } finally {
    hook.unmount();
    client.clear();
  }
});

it.each([allowedSeed, deniedSeed])(
  'checks a stale browser grant once without cancelling the denial ($initialProfile.canViewActivity)',
  async (seed) => {
    const client = new QueryClient();
    client.setQueryData(['userProfile', 'climber'], structuredClone(allowedProfile), {
      updatedAt: Date.now() - 60_000,
    });
    client.setQueryData(['userTicks', 'climber'], allowedSeed.initialAllBoardsTicks);
    const hook = mountProfile(client, seed);
    try {
      await waitFor(() => expect(hook.result.current.profile?.canViewActivity).toBe(false));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(fetch).toHaveBeenCalledOnce();
      expect(request).not.toHaveBeenCalled();
      expect(hook.renders.every((render) => render.filteredLogbook.length === 0)).toBe(true);
    } finally {
      hook.unmount();
      client.clear();
    }
  },
);

it('ignores a replayed overview even when only its beta snapshot was cleared', async () => {
  const client = new QueryClient();
  client.setQueryData(['userProfile', 'climber'], allowedProfile);
  client.setQueryData(['userBetaLinks', 'climber'], []);
  client
    .getQueryCache()
    .find({ queryKey: ['userBetaLinks', 'climber'] })
    ?.setState({ data: undefined, dataUpdatedAt: 0, status: 'pending' });
  const hook = mountProfile(client, allowedSeed);
  try {
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(hook.renders.every((render) => !render.canSeedActivity)).toBe(true);
    expect(hook.renders.every((render) => render.filteredLogbook.length === 0)).toBe(true);
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('does not restore old activity or beta if checking an older grant fails after a 404', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  let hook = mountProfile(client, allowedSeed);
  try {
    client.setQueryData(['userBetaLinks', 'climber'], [{ id: 'old' }]);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
    await act(() => client.invalidateQueries({ queryKey: ['userProfile', 'climber'] }));
    await waitFor(() => expect(hook.result.current.notFound).toBe(true));
    hook.unmount();
    request.mockClear();
    vi.mocked(fetch).mockImplementation(async () => new Response(null, { status: 500 }));
    hook = mountProfile(client, structuredClone(allowedSeed));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(client.getQueryState(['userProfile', 'climber'])?.status).toBe('error');
    expect(hook.renders.every((render) => render.profile === null && render.notFound)).toBe(true);
    expect(client.getQueryData(['userBetaLinks', 'climber'])).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  } finally {
    hook.unmount();
    client.clear();
    errorLog.mockRestore();
  }
});
