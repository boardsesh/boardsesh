import { gql } from 'graphql-request';
import type { RenderBoardConfig } from '@boardsesh/shared-schema';

export const GET_USER_ASCENTS_FEED = gql`
  query GetUserAscentsFeed($userId: ID!, $input: AscentFeedInput) {
    userAscentsFeed(userId: $userId, input: $input) {
      items {
        uuid
        climbUuid
        climbName
        setterUsername
        boardType
        boardId
        boardDisplayName
        layoutId
        renderBoard {
          layoutId
          sizeId
          setIds
        }
        angle
        isMirror
        status
        attemptCount
        quality
        effectiveQuality
        difficulty
        difficultyName
        consensusDifficulty
        consensusDifficultyName
        boardseshDifficulty
        boardseshConfidence
        qualityAverage
        isBenchmark
        isNoMatch
        characteristics
        comment
        climbedAt
        frames
        hasBetaVideo
        hasTickBetaVideo
      }
      totalCount
      hasMore
    }
  }
`;

// Type for individual ascent feed item
export type AscentFeedItem = {
  uuid: string;
  climbUuid: string;
  climbName: string;
  setterUsername: string | null;
  boardType: string;
  boardId: number | null;
  boardDisplayName: string | null;
  layoutId: number | null;
  /**
   * Board to draw this ascent on — the one it was climbed on, or the closest of
   * the climber's own. Optional so fixtures and non-feed producers of this shape
   * stay valid; consumers fall back to the layout default when it's absent.
   */
  renderBoard?: RenderBoardConfig | null;
  angle: number;
  isMirror: boolean;
  status: 'flash' | 'send' | 'attempt';
  attemptCount: number;
  quality: number | null;
  // COALESCE(quality, the climber's own synced star rating from
  // board_climb_ratings). What the "user stars" column should read — falls back
  // to the Kilter-synced rating when a pulled tick has no per-tick quality.
  // 1-5 native (no rescaling); null when neither exists. Optional (like
  // hasBetaVideo) so fixtures and non-feed producers of this shape stay valid;
  // UI reads `effectiveQuality ?? quality`.
  effectiveQuality?: number | null;
  difficulty: number | null;
  difficultyName: string | null;
  consensusDifficulty: number | null;
  consensusDifficultyName: string | null;
  // Boardsesh grade (COALESCE(universal, local)) + confidence tier for this
  // ascent's climb at its angle. Null when no grade row exists; UI keeps the
  // legacy consensus when null or confidence is 'setter_only'.
  boardseshDifficulty: number | null;
  boardseshConfidence: string | null;
  qualityAverage: number | null;
  isBenchmark: boolean;
  isNoMatch: boolean;
  // Structured climb characteristics (e.g. 'no_match', 'method_footless').
  // Decode with the CLIMB_CHARACTERISTICS helpers (isNoMatch / getMoonBoardMethod).
  characteristics?: string[] | null;
  comment: string;
  climbedAt: string;
  frames: string | null;
  /**
   * Whether the user has beta for this climb, including legacy links. Kept
   * optional so fixtures and non-feed producers of this shape stay valid; UI
   * guards on `=== true`.
   */
  hasBetaVideo?: boolean | null;
  /** Beta attached to this exact tick; distinct from climb-wide hasBetaVideo. */
  hasTickBetaVideo?: boolean | null;
};

// Type for the feed query variables
export type GetUserAscentsFeedQueryVariables = {
  userId: string;
  input?: {
    limit?: number;
    offset?: number;
    boardType?: string;
    boardTypes?: string[];
    layoutIds?: number[];
    status?: 'flash' | 'send' | 'attempt';
    statusMode?: 'both' | 'send' | 'attempt';
    flashOnly?: boolean;
    climbName?: string;
    climbUuid?: string;
    sortBy?:
      | 'recent'
      | 'hardest'
      | 'easiest'
      | 'mostAttempts'
      | 'climbName'
      | 'loggedGrade'
      | 'consensusGrade'
      | 'date'
      | 'attemptCount';
    sortOrder?: 'asc' | 'desc';
    secondarySortBy?: 'climbName' | 'loggedGrade' | 'consensusGrade' | 'date' | 'attemptCount';
    secondarySortOrder?: 'asc' | 'desc';
    minDifficulty?: number;
    maxDifficulty?: number;
    minAngle?: number;
    maxAngle?: number;
    benchmarkOnly?: boolean;
    minQuality?: number;
    setterUsernames?: string[];
    /**
     * Inclusive start. The logbook sends an ISO timestamp (the climber's local
     * midnight); a bare `YYYY-MM-DD` still means that UTC day.
     */
    fromDate?: string;
    /**
     * The logbook sends an ISO timestamp, EXCLUSIVE (local midnight after the
     * last day); a bare `YYYY-MM-DD` still means through the end of that UTC day.
     */
    toDate?: string;
  };
};

// Type for the feed query response
export type GetUserAscentsFeedQueryResponse = {
  userAscentsFeed: {
    items: AscentFeedItem[];
    totalCount: number;
    hasMore: boolean;
  };
};
