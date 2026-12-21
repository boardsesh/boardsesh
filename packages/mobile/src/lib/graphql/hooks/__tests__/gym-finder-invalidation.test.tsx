// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => randomUUID() }));
vi.mock('../../../../hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => () => true }));
// The hooks barrel re-exports siblings that pull in react-native / expo-router.
// The gym mutations touch none of them, so stub the heavy re-exports.
vi.mock('react-native', () => ({}));
vi.mock('../../../auth-store', () => ({
  getAuthToken: async () => null,
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../use-infinite-search-climbs', () => ({ useInfiniteSearchClimbs: vi.fn() }));
vi.mock('../use-similar-climbs', () => ({ useSimilarClimbs: vi.fn() }));
vi.mock('../use-beta-link-preview', () => ({ useBetaLinkPreview: vi.fn() }));
vi.mock('../use-mobile-climb-actions-data', () => ({ useMobileClimbActionsData: vi.fn() }));
vi.mock('../use-you-data', () => ({
  useAllBoardsTicks: vi.fn(),
  useUserProfileStats: vi.fn(),
  useUserClimbPercentile: vi.fn(),
  useUserAscentsFeed: vi.fn(),
  useSessionGroupedFeed: vi.fn(),
}));
vi.mock('../use-you-profile-data', () => ({ useYouProfileData: vi.fn() }));
vi.mock('../use-social', () => ({
  useVote: vi.fn(),
  useBulkVoteSummaries: vi.fn(),
  useComments: vi.fn(),
  useAddComment: vi.fn(),
}));
vi.mock('../use-session-detail', () => ({ useSessionDetail: vi.fn(), useSessionPreview: vi.fn() }));
vi.mock('../use-delete-account', () => ({ useDeleteAccountInfo: vi.fn(), useDeleteAccount: vi.fn() }));
vi.mock('../use-integrations', () => ({
  useIntegrationStatuses: vi.fn(),
  useDisconnectIntegration: vi.fn(),
  useSetIntegrationAutoSync: vi.fn(),
  useSyncSessionToIntegration: vi.fn(),
}));

import {
  useCreateBoard,
  useDeleteBoard,
  useDeleteGym,
  useDetachBoardFromGym,
  useLinkBoardToGym,
  useRequestGymClaim,
  useUpdateBoard,
  useUpdateGym,
  useUpdateSprayWall,
} from '../index';
import { useCreateGym } from '../use-create-gym';
import { refreshAfterOwnPrivacyChange } from '../../../privacy/privacy-cache';

// One cached entry per gym list the finder and the add-a-board gym step read.
const GYM_LIST_KEYS = [
  ['gymFinderGyms', { latitude: 33.75, longitude: -84.39, radiusKm: 50, limit: 50 }],
  ['gymFinderNameMatches', 'boulder'],
  ['nearbyGyms', 33.75, -84.39],
] as const;

type GymWrite = {
  name: string;
  response: Record<string, unknown>;
  /** A hook returning the write, so the test renders it before sending inside `act`. */
  useWrite: () => () => Promise<unknown>;
};

const GYM_WRITES: GymWrite[] = [
  {
    name: 'creating a gym',
    response: { createGym: { uuid: 'gym-1' } },
    useWrite: () => {
      const { mutateAsync } = useCreateGym();
      return () => mutateAsync({ name: 'Boulder Space', latitude: 1, longitude: 2 });
    },
  },
  {
    name: 'editing a gym',
    response: { updateGym: { uuid: 'gym-1' } },
    useWrite: () => {
      const { mutateAsync } = useUpdateGym();
      return () => mutateAsync({ gymUuid: 'gym-1', name: 'Renamed' });
    },
  },
  {
    name: 'deleting a gym',
    response: { deleteGym: true },
    useWrite: () => {
      const { mutateAsync } = useDeleteGym();
      return () => mutateAsync('gym-1');
    },
  },
  {
    name: 'linking a board to a gym',
    response: { linkBoardToGym: { uuid: 'board-1' } },
    useWrite: () => {
      const { mutateAsync } = useLinkBoardToGym();
      return () => mutateAsync({ boardUuid: 'board-1', gymUuid: 'gym-1' });
    },
  },
  {
    name: 'taking a board off a gym',
    response: { detachBoardFromGym: true },
    useWrite: () => {
      const { mutateAsync } = useDetachBoardFromGym();
      return () => mutateAsync({ boardUuid: 'board-1', gymUuid: 'gym-1' });
    },
  },
  {
    name: 'an approved gym claim',
    response: { requestGymClaim: { status: 'approved' } },
    useWrite: () => {
      const { mutateAsync } = useRequestGymClaim();
      return () => mutateAsync({ gymUuid: 'gym-1' } as never);
    },
  },
  {
    name: 'adding a board',
    response: { createBoard: { uuid: 'board-1' } },
    useWrite: () => {
      const { mutateAsync } = useCreateBoard();
      return () => mutateAsync({ boardType: 'kilter', gymUuid: 'gym-1' } as never);
    },
  },
  {
    name: 'editing a board',
    response: { updateBoard: { uuid: 'board-1' } },
    useWrite: () => {
      const { mutateAsync } = useUpdateBoard();
      return () => mutateAsync({ boardUuid: 'board-1', isUnlisted: true } as never);
    },
  },
  {
    name: 'editing a spray wall',
    response: { updateSprayWall: { uuid: 'wall-1', layoutId: 5 } },
    useWrite: () => {
      const { mutateAsync } = useUpdateSprayWall();
      return () => mutateAsync({ uuid: 'wall-1', isPublic: false } as never);
    },
  },
  {
    name: 'deleting a board',
    response: { deleteBoard: true },
    useWrite: () => {
      const { mutateAsync } = useDeleteBoard();
      return () => mutateAsync('board-1');
    },
  },
];

function seededClient(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  for (const key of GYM_LIST_KEYS) {
    client.setQueryData(key, { gyms: [] });
  }
  return client;
}

describe('gym and board writes refresh every gym list', () => {
  it.each(GYM_WRITES)('$name marks the finder rows, its name matches and nearbyGyms stale', async (gymWrite) => {
    request.mockReset().mockResolvedValueOnce(gymWrite.response);
    const client = seededClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(gymWrite.useWrite, { wrapper });
    await act(async () => {
      await result.current();
    });
    expect(GYM_LIST_KEYS.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, true]);
  });

  // Board visibility and access go through the privacy screens, which refresh
  // everything but a short list of roots. The gym lists must stay off it.
  it('a board privacy change marks every gym list stale', async () => {
    const client = seededClient();
    await refreshAfterOwnPrivacyChange(client);
    expect(GYM_LIST_KEYS.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, true]);
  });
});
