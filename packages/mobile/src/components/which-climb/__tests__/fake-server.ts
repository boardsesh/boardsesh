import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { HoldsFilter, UserBoard } from '@boardsesh/shared-schema';
import { CAVE, GARAGE, sent } from './logs-and-boards';

type FeedInput = Record<string, unknown> & {
  statusMode?: string;
  climbName?: string;
  offset: number;
  limit: number;
};
type SearchInput = {
  name: string;
  page: number;
  sizeId: number;
  setIds: string;
  boulders?: boolean;
  routes?: boolean;
  holdsFilter?: HoldsFilter;
  sprayWallUuid?: string;
};

const atFirst = () => ({
  logs: [sent('morning', -6), sent('match', 1), sent('next', 3)] as AscentFeedItem[],
  feed: [] as FeedInput[],
  searched: [] as SearchInput[],
  boards: [GARAGE, CAVE] as UserBoard[],
  activeBoard: null as UserBoard | null,
  /** The list of them that the rest of the app asked for when it started. */
  known: null as UserBoard[] | null,
  /** What the phone still knows of them when there is no signal. */
  downloaded: [] as UserBoard[],
  /** Each of them holds up, or refuses, what is asked for. */
  onFeed: async (_input: FeedInput) => {},
  onSearch: async (_input: SearchInput) => {},
  onBoards: async () => {},
  climbs: (_input: SearchInput): { climbs: { uuid: string }[]; hasMore: boolean } => ({ climbs: [], hasMore: false }),
});

/** What the server knows, and what it was asked. */
export const server = atFirst();
export const resetServer = () => void Object.assign(server, atFirst());

/** Stand-ins for the modules that reach the server or the phone's storage. */
export const modules = {
  client: { getHttpClient: () => null },
  artwork: {
    useSessionArtworkRequest:
      () =>
      async (_document: string, { input }: { input: FeedInput }) => {
        server.feed.push(input);
        await server.onFeed(input);
        const { statusMode, climbName, offset, limit } = input;
        const items = server.logs
          .filter(({ status }) => statusMode === 'both' || (status === 'attempt') === (statusMode === 'attempt'))
          .filter(({ climbName: own }) => climbName === undefined || own.includes(climbName))
          .sort((one, other) => other.climbedAt.localeCompare(one.climbedAt));
        const hasMore = items.length > offset + limit;
        return { userAscentsFeed: { items: items.slice(offset, offset + limit), hasMore, totalCount: items.length } };
      },
  },
  offlineRequest: {
    offlineAwareRequest: async (_document: string, { input }: { input: SearchInput }) => {
      server.searched.push(input);
      await server.onSearch(input);
      return { searchClimbs: server.climbs(input) };
    },
  },
  viewer: { useViewerUserId: () => 'alex' },
  auth: { useAuth: () => ({ isAuthenticated: true }) },
  hooks: async () => {
    const { useQuery } = await import('@tanstack/react-query');
    const { myBoardsQueryKey } = await import('../../../lib/graphql/query-keys');
    const queryFn = async (limit = 20) => {
      await server.onBoards();
      if (limit > 50) {
        throw new Error('The server gives 50 at most');
      }
      return { boards: server.boards.slice(0, limit) };
    };
    return {
      useMyBoards: (input: { limit?: number } | undefined, { enabled }: { enabled: boolean }) =>
        useQuery({ queryKey: myBoardsQueryKey(input), queryFn: () => queryFn(input?.limit), enabled }),
    };
  },
  offlineBoards: { useOfflineBoards: () => server.downloaded },
  activeBoard: { useActiveBoard: () => ({ data: server.activeBoard }) },
};
