// Unit-tests a mutation of the REAL graphql hooks barrel, with the network
// mocked so the hook factory can run outside a render tree.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const invalidateQueries = vi.fn();
type MutationConfig<TVariables> = {
  mutationFn: (variables: TVariables) => Promise<unknown>;
  onSuccess?: (_data: unknown, variables: TVariables) => void;
};
vi.mock('@tanstack/react-query', () => ({
  useMutation: <TVariables>(config: MutationConfig<TVariables>) => config,
  useQueryClient: () => ({ invalidateQueries }),
}));

const request = vi.fn();
vi.mock('../client', () => ({
  getHttpClient: () => ({ request }),
}));

vi.mock('react-native', () => ({}));
vi.mock('../hooks/use-infinite-search-climbs', () => ({ useInfiniteSearchClimbs: vi.fn() }));
vi.mock('../hooks/use-beta-link-preview', () => ({ useBetaLinkPreview: vi.fn() }));
vi.mock('../hooks/use-mobile-climb-actions-data', () => ({ useMobileClimbActionsData: vi.fn() }));
vi.mock('../hooks/use-you-data', () => ({
  useAllBoardsTicks: vi.fn(),
  useUserProfileStats: vi.fn(),
  useUserClimbPercentile: vi.fn(),
  useUserAscentsFeed: vi.fn(),
  useSessionGroupedFeed: vi.fn(),
}));
vi.mock('../hooks/use-you-profile-data', () => ({ useYouProfileData: vi.fn() }));
vi.mock('../hooks/use-social', () => ({
  useVote: vi.fn(),
  useBulkVoteSummaries: vi.fn(),
  useComments: vi.fn(),
  useAddComment: vi.fn(),
}));
vi.mock('../hooks/use-session-detail', () => ({ useSessionDetail: vi.fn(), useSessionPreview: vi.fn() }));

import { useDeleteDraftClimb } from '../hooks';

type ConfigOf<TVariables> = {
  mutationFn: (variables: TVariables) => Promise<unknown>;
  onSuccess?: (_data: unknown, variables: TVariables) => void;
};
const asConfig = <TVariables>(hookResult: unknown): ConfigOf<TVariables> => hookResult as ConfigOf<TVariables>;

beforeEach(() => {
  invalidateQueries.mockClear();
  request.mockReset();
});

// #3471: the infinite Climbs-tab list (['infiniteSearchClimbs']) must self-heal
// on the same completion paths as the plain ['searchClimbs'] cache, not just on
// a board sync — otherwise a deleted climb keeps showing until staleTime expires.
describe('useDeleteDraftClimb onSuccess invalidation', () => {
  it('invalidates searchClimbs, infiniteSearchClimbs, and searchClimbsCount', async () => {
    request.mockResolvedValue({ deleteDraftClimb: true });
    type DeleteDraftVariables = { uuid: string; boardType: string };
    const { mutationFn, onSuccess } = asConfig<DeleteDraftVariables>(useDeleteDraftClimb());
    const variables: DeleteDraftVariables = { uuid: 'draft-1', boardType: 'kilter' };

    const data = await mutationFn(variables);
    onSuccess?.(data, variables);

    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['searchClimbs'] });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['infiniteSearchClimbs'] });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['searchClimbsCount'] });
  });
});
