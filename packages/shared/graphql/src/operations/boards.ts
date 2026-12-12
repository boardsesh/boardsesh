import { gql } from 'graphql-request';
import type {
  UserBoard,
  UserBoardConnection,
  BoardLeaderboard,
  CreateBoardInput,
  UpdateBoardInput,
  BoardLeaderboardInput,
  MyBoardsInput,
  FollowBoardInput,
  SearchBoardsInput,
  PopularBoardConfigConnection,
  PopularBoardConfigsInput,
  BoardDiscoveryBoard,
  BoardDiscoveryInput,
  ExistingWallCandidates,
  ExistingWallCandidatesInput,
  FriendBoardConnection,
  SerialBoardRequestCard,
} from '@boardsesh/shared-schema';

// ============================================
// Board Queries
// ============================================

export const GET_BOARD_DISCOVERY = gql`
  query GetBoardDiscovery($input: BoardDiscoveryInput) {
    boardDiscovery(input: $input) {
      uuid
      slug
      name
      boardType
      layoutId
      sizeId
      setIds
      angle
      gymUuid
      gymName
      gymSlug
      locationName
      uniqueClimbers
      currentClimb {
        uuid
        name
        frames
        angle
      }
      popularClimb {
        uuid
        name
        frames
        angle
      }
    }
  }
`;

export type GetBoardDiscoveryQueryResponse = { boardDiscovery: BoardDiscoveryBoard[] };
export type GetBoardDiscoveryQueryVariables = { input?: BoardDiscoveryInput };

/**
 * The one board selection. Every document that returns a `UserBoard` selects
 * this, so a board read through any of them carries the same fields.
 *
 * The field ORDER is load-bearing: `GetBoard` is replayed from recorded
 * fixtures keyed on the query text (docs/qa/mobile-screenshot-fixtures.md), and
 * that set cannot be re-recorded. Append a field at the end and the screenshot
 * drift test tells you the recorded `GetBoard` no longer matches.
 */
export const BOARD_FIELDS = `
  sprayImport {
    wallUuid
    versionId
    detectionId
    stage
    queuePosition
    retryAt
    resetOfWallUuid
  }
  uuid
  slug
  ownerId
  ownerDisplayName
  ownerAvatarUrl
  boardType
  layoutId
  sizeId
  setIds
  name
  description
  locationName
  latitude
  longitude
  isPublic
  isUnlisted
  hideLocation
  isOwned
  angle
  isAngleAdjustable
  hasLeds
  litByWallDevice
  createdAt
  layoutName
  sizeName
  sizeDescription
  setNames
  totalAscents
  uniqueClimbers
  followerCount
  commentCount
  isFollowedByMe
  gymId
  gymUuid
  gymName
  distanceMeters
  serialNumber
  timerName
  canEdit
  isPinnedByMe
  canDelete
  canRemoveFromGym
  openReportCount
  viewerHasOpenReport
`;

/**
 * `BOARD_FIELDS` plus the numeric `boardId` the wall-presence feed is keyed on.
 * Kept out of `BOARD_FIELDS` itself only because the recorded `GetBoard` text
 * does not select it.
 */
const BOARD_FIELDS_WITH_BOARD_ID = `${BOARD_FIELDS}  boardId
`;

/**
 * MoonBoard link mode (#7220), on its own operation on purpose: adding these
 * fields to `BOARD_FIELDS` would change the recorded `GetBoard` / `GetMyBoards`
 * / gym-switcher documents (screenshot fixtures) and break those whole lists on
 * any client that meets a backend without the fields. Only MoonBoard surfaces
 * ask for it, and a failure degrades to "no choice stored".
 */
export const GET_BOARD_LINK_MODE = gql`
  query GetBoardLinkMode($boardUuid: ID!) {
    board(boardUuid: $boardUuid) {
      uuid
      boardType
      moonboardLinkMode
      moonboardLinkDetected
      moonboardLinkModeEffective
    }
  }
`;

export type GetBoardLinkModeQueryResponse = {
  board: Pick<
    UserBoard,
    'uuid' | 'boardType' | 'moonboardLinkMode' | 'moonboardLinkDetected' | 'moonboardLinkModeEffective'
  > | null;
};

export const GET_BOARD = gql`
  query GetBoard($boardUuid: ID!) {
    board(boardUuid: $boardUuid) {
      ${BOARD_FIELDS}
    }
  }
`;

/**
 * The board behind a gym-website embed. Its own operation because the embed
 * subscribes to wall presence and needs `boardId`, which `GetBoard` cannot
 * select without changing its recorded text.
 */
export const GET_EMBED_BOARD = gql`
  query GetEmbedBoard($boardUuid: ID!) {
    board(boardUuid: $boardUuid) {
      ${BOARD_FIELDS_WITH_BOARD_ID}
    }
  }
`;

export const GET_BOARD_BY_SLUG = gql`
  query GetBoardBySlug($slug: String!) {
    boardBySlug(slug: $slug) {
      ${BOARD_FIELDS_WITH_BOARD_ID}
      gymIsListed
    }
  }
`;

export const GET_MY_BOARDS = gql`
  query GetMyBoards($input: MyBoardsInput) {
    myBoards(input: $input) {
      boards {
        ${BOARD_FIELDS_WITH_BOARD_ID}
      }
      totalCount
      hasMore
    }
  }
`;

// Home boards owned by people the viewer follows ("A friend's board"). `board`
// is only set for CAN_CLIMB; the preview is all a request row may show.
export const GET_FRIENDS_BOARDS = gql`
  query GetFriendsBoards($input: FriendsBoardsInput) {
    friendsBoards(input: $input) {
      items {
        viewerAccess
        owner {
          userId
          displayName
          avatarUrl
        }
        preview {
          uuid
          name
          boardType
          layoutId
          sizeId
          setIds
          angle
        }
        board {
          ${BOARD_FIELDS_WITH_BOARD_ID}
        }
      }
      totalCount
      hasMore
    }
  }
`;

export const GET_DEFAULT_BOARD = gql`
  query GetDefaultBoard {
    defaultBoard {
      ${BOARD_FIELDS_WITH_BOARD_ID}
    }
  }
`;

export const SEARCH_BOARDS = gql`
  query SearchBoards($input: SearchBoardsInput!) {
    searchBoards(input: $input) {
      boards {
        ${BOARD_FIELDS_WITH_BOARD_ID}
      }
      totalCount
      hasMore
    }
  }
`;

/** Public directory projection; the resolver fixes spray and anonymous visibility. */
export const SEARCH_SPRAY_WALLS_DIRECTORY = gql`
  query SearchSprayWallsDirectory($input: SearchBoardsInput!) {
    searchBoards: publicSprayWalls(input: $input) {
      boards {
        uuid
        slug
        name
        angle
        locationName
        latitude
        longitude
        distanceMeters
        gymName
      }
      totalCount
      hasMore
    }
  }
`;

export const GET_BOARD_LEADERBOARD = gql`
  query GetBoardLeaderboard($input: BoardLeaderboardInput!) {
    boardLeaderboard(input: $input) {
      boardUuid
      entries {
        userId
        userDisplayName
        userAvatarUrl
        rank
        totalSends
        totalFlashes
        hardestGrade
        hardestGradeName
        totalSessions
      }
      totalCount
      hasMore
      periodLabel
    }
  }
`;

/**
 * The walls a gym already has, of one board type, that a climber may be about
 * to add again (#8151): the gym, listings merged into it and public listings
 * within 150 m. Send the draft's layout, size and sets to get a `matchKind` per
 * wall; without them the list is just the gym's walls. A failed lookup throws,
 * it never answers with an empty list. See docs/product/existing-wall-check.md.
 */
export const EXISTING_WALL_CANDIDATES = gql`
  query ExistingWallCandidates($input: ExistingWallCandidatesInput!) {
    existingWallCandidates(input: $input) {
      candidates {
        board {
          ${BOARD_FIELDS}
        }
        matchKind
        missingSetIds
        extraSetIds
        source
        gymName
        gymDistanceMeters
      }
      truncated
    }
  }
`;

export const GET_POPULAR_BOARD_CONFIGS = gql`
  query GetPopularBoardConfigs($input: PopularBoardConfigsInput) {
    popularBoardConfigs(input: $input) {
      configs {
        boardType
        layoutId
        layoutName
        sizeId
        sizeName
        sizeDescription
        setIds
        setNames
        climbCount
        totalAscents
        boardCount
        displayName
      }
      totalCount
      hasMore
    }
  }
`;

export const GET_BOARDS_BY_SERIAL_NUMBERS = gql`
  query GetBoardsBySerialNumbers($serialNumbers: [String!]!, $boardType: String) {
    boardsBySerialNumbers(serialNumbers: $serialNumbers, boardType: $boardType) {
      ${BOARD_FIELDS_WITH_BOARD_ID}
    }
  }
`;

export const GET_OBSERVED_BOARD_SERIAL_MATCHES = gql`
  query GetObservedBoardSerialMatches($input: [ObservedBoardSerialInput!]!) {
    observedBoardSerialMatches(input: $input) {
      boardType
      observedSerialNumber
      candidates {
        ${BOARD_FIELDS_WITH_BOARD_ID}
      }
    }
  }
`;

/**
 * The same lookup for the picker's In range slot, which also asks for the
 * request cards: whose private home board the climber is standing at, so they
 * can ask to climb on it. Each card spends a slot of the climber's hourly,
 * daily and 30-day caps, so only a surface that draws them asks.
 */
export const GET_OBSERVED_BOARD_SERIAL_MATCHES_WITH_REQUEST_CARDS = gql`
  query GetObservedBoardSerialMatchesWithRequestCards($input: [ObservedBoardSerialInput!]!) {
    observedBoardSerialMatches(input: $input) {
      boardType
      observedSerialNumber
      candidates {
        ${BOARD_FIELDS_WITH_BOARD_ID}
      }
      candidateRequestCards {
        requested
        ownerDisplayName
        ownerAvatarUrl
        preview {
          uuid
          name
          boardType
          layoutId
          sizeId
          setIds
          angle
        }
      }
    }
  }
`;

export const GET_MY_BOARD_SERIAL_CONFIGS = gql`
  query GetMyBoardSerialConfigs($serialNumbers: [String!]!) {
    myBoardSerialConfigs(serialNumbers: $serialNumbers) {
      serialNumber
      boardName
      layoutId
      sizeId
      setIds
      apiLevel
      updatedAt
      boardUuid
      boardSlug
    }
  }
`;

// ============================================
// Board Mutations
// ============================================

export const CREATE_BOARD = gql`
  mutation CreateBoard($input: CreateBoardInput!) {
    createBoard(input: $input) {
      ${BOARD_FIELDS_WITH_BOARD_ID}
    }
  }
`;

export const UPDATE_BOARD = gql`
  mutation UpdateBoard($input: UpdateBoardInput!) {
    updateBoard(input: $input) {
      ${BOARD_FIELDS_WITH_BOARD_ID}
    }
  }
`;

export const DELETE_BOARD = gql`
  mutation DeleteBoard($boardUuid: ID!) {
    deleteBoard(boardUuid: $boardUuid)
  }
`;

export const FOLLOW_BOARD = gql`
  mutation FollowBoard($input: FollowBoardInput!) {
    followBoard(input: $input)
  }
`;

export const UNFOLLOW_BOARD = gql`
  mutation UnfollowBoard($input: FollowBoardInput!) {
    unfollowBoard(input: $input)
  }
`;

export const PIN_BOARD = gql`
  mutation PinBoard($input: PinBoardInput!) {
    pinBoard(input: $input)
  }
`;

export const UNPIN_BOARD = gql`
  mutation UnpinBoard($input: PinBoardInput!) {
    unpinBoard(input: $input)
  }
`;

export const RECORD_BOARD_OPENED = gql`
  mutation RecordBoardOpened($input: RecordBoardOpenedInput!) {
    recordBoardOpened(input: $input)
  }
`;

export const RECORD_BOARD_SERIAL = gql`
  mutation RecordBoardSerial($input: RecordBoardSerialInput!) {
    recordBoardSerial(input: $input) {
      serialNumber
      boardName
      layoutId
      sizeId
      setIds
      apiLevel
      updatedAt
      boardUuid
      boardSlug
    }
  }
`;

// ============================================
// Query/Mutation Variable Types
// ============================================

export type GetBoardQueryVariables = {
  boardUuid: string;
};

export type GetBoardQueryResponse = {
  board: UserBoard | null;
};

export type GetBoardBySlugQueryVariables = {
  slug: string;
};

export type GetBoardBySlugQueryResponse = {
  boardBySlug: UserBoard | null;
};

export type GetMyBoardsQueryVariables = {
  input?: MyBoardsInput;
};

export type GetMyBoardsQueryResponse = {
  myBoards: UserBoardConnection;
};

export type GetFriendsBoardsQueryVariables = {
  input?: { query?: string | null; limit?: number | null; offset?: number | null };
};

export type GetFriendsBoardsQueryResponse = {
  friendsBoards: FriendBoardConnection;
};

export type GetDefaultBoardQueryResponse = {
  defaultBoard: UserBoard | null;
};

export type SearchBoardsQueryVariables = {
  input: SearchBoardsInput;
};

export type SearchBoardsQueryResponse = {
  searchBoards: UserBoardConnection;
};

export type SprayWallDirectoryEntry = {
  uuid: string;
  slug: string;
  name: string;
  angle: number;
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number | null;
  gymName: string | null;
};

export type SearchSprayWallsDirectoryQueryVariables = { input: SearchBoardsInput };

export type SearchSprayWallsDirectoryQueryResponse = {
  searchBoards: {
    boards: SprayWallDirectoryEntry[];
    totalCount: number;
    hasMore: boolean;
  };
};

export type GetBoardLeaderboardQueryVariables = {
  input: BoardLeaderboardInput;
};

export type GetBoardLeaderboardQueryResponse = {
  boardLeaderboard: BoardLeaderboard;
};

export type CreateBoardMutationVariables = {
  input: CreateBoardInput;
};

export type CreateBoardMutationResponse = {
  createBoard: UserBoard;
};

export type UpdateBoardMutationVariables = {
  input: UpdateBoardInput;
};

export type UpdateBoardMutationResponse = {
  updateBoard: UserBoard;
};

export type DeleteBoardMutationVariables = {
  boardUuid: string;
};

export type DeleteBoardMutationResponse = {
  deleteBoard: boolean;
};

export type FollowBoardMutationVariables = {
  input: FollowBoardInput;
};

export type FollowBoardMutationResponse = {
  followBoard: boolean;
};

export type UnfollowBoardMutationVariables = {
  input: FollowBoardInput;
};

export type UnfollowBoardMutationResponse = {
  unfollowBoard: boolean;
};

export type PinBoardInput = {
  boardUuid: string;
};

export type PinBoardMutationVariables = {
  input: PinBoardInput;
};

export type PinBoardMutationResponse = {
  pinBoard: boolean;
};

// Same input as PinBoard — UNPIN_BOARD declares `$input: PinBoardInput!` — but
// spelled out so the pair matches Follow/Unfollow above and a caller can name
// the mutation it is actually sending.
export type UnpinBoardMutationVariables = {
  input: PinBoardInput;
};

export type UnpinBoardMutationResponse = {
  unpinBoard: boolean;
};

export type RecordBoardOpenedInput = {
  boardUuid: string;
};

export type RecordBoardOpenedMutationVariables = {
  input: RecordBoardOpenedInput;
};

export type RecordBoardOpenedMutationResponse = {
  recordBoardOpened: boolean;
};

export type GetPopularBoardConfigsQueryVariables = {
  input?: PopularBoardConfigsInput;
};

export type GetPopularBoardConfigsQueryResponse = {
  popularBoardConfigs: PopularBoardConfigConnection;
};

export type ExistingWallCandidatesQueryVariables = {
  input: ExistingWallCandidatesInput;
};

export type ExistingWallCandidatesQueryResponse = {
  existingWallCandidates: ExistingWallCandidates;
};

export type GetBoardsBySerialNumbersQueryVariables = {
  serialNumbers: string[];
  // The board type advertised in the BLE device name. Sent only when every
  // serial in the request advertises the same type; a mixed scan omits it and
  // the caller filters per serial instead.
  boardType?: string;
};

export type GetBoardsBySerialNumbersQueryResponse = {
  boardsBySerialNumbers: UserBoard[];
};

export type ObservedBoardSerialInput = { boardType: string; observedSerialNumber: string };
export type ObservedBoardSerialMatch = ObservedBoardSerialInput & { candidates: UserBoard[] };
export type GetObservedBoardSerialMatchesQueryResponse = {
  observedBoardSerialMatches: ObservedBoardSerialMatch[];
};
export type GetObservedBoardSerialMatchesWithRequestCardsQueryResponse = {
  observedBoardSerialMatches: Array<
    ObservedBoardSerialMatch & { candidateRequestCards: Array<SerialBoardRequestCard | null> }
  >;
};

export type BoardSerialConfig = {
  serialNumber: string;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  apiLevel: number | null;
  updatedAt: string;
  boardUuid: string | null;
  boardSlug: string | null;
};

export type GetMyBoardSerialConfigsQueryVariables = {
  serialNumbers: string[];
};

export type GetMyBoardSerialConfigsQueryResponse = {
  myBoardSerialConfigs: BoardSerialConfig[];
};

export type RecordBoardSerialInput = {
  serialNumber: string;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  apiLevel?: number | null;
  boardUuid?: string | null;
};

export type RecordBoardSerialMutationVariables = {
  input: RecordBoardSerialInput;
};

export type RecordBoardSerialMutationResponse = {
  recordBoardSerial: BoardSerialConfig | null;
};

/** Headline usage numbers for the marketing site. Public, no variables. */
export const GET_COMMUNITY_STATS = gql`
  query GetCommunityStats {
    communityStats {
      climbersLast30Days
      litLast30Days
      computedAt
    }
  }
`;

export type CommunityStats = {
  climbersLast30Days: number;
  litLast30Days: number;
  computedAt: string;
};

export type GetCommunityStatsQueryResponse = { communityStats: CommunityStats };
