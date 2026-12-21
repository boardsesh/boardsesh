import { gql } from 'graphql-request';
import type { Climb, ClimbSearchInput } from '@boardsesh/shared-schema';

// GetClimb and SearchClimbs replay against recorded document hashes.
// Preserve field order when editing these lists (docs/qa/mobile-screenshot-fixtures.md).

// Selection for search/list views.
//
// It used to omit `description` on the premise that no list UI renders it.
// #4494 overturned that premise: opening a climb from the list lands in the
// play drawer, which renders the setter's notes, so a search result that drops
// the field leaves the drawer blank for every climb reached through the list.
// packages/backend/src/__tests__/operations-schema-validation.test.ts guards
// it against being re-slimmed. Cost is small: mean description length in the
// catalog is 18 characters (max 254) against a `frames` string already on the
// wire.
// published_at/created_at are used by the create form to enforce the 24h
// post-publish edit window.
const CLIMB_SEARCH_FIELDS = `
  uuid
  boardType
  layoutId
  setter_username
  userId
  name
  description
  frames
  controllerRouteUuid
  angle
  statsAngle
  ascensionist_count
  difficulty
  myDifficulty
  quality_average
  stars
  difficulty_error
  benchmark_difficulty
  is_draft
  is_hidden
  is_no_match
  characteristics
  published_at
  created_at
  userAscents
  userAttempts
  framesCount
  framesPace
  boardseshDifficulty
  boardseshConfidence
  compatibleSizeIds
  missingHoldCount
`;

const CLIMB_DETAIL_FIELDS = `
  uuid
  boardType
  layoutId
  setter_username
  userId
  name
  description
  frames
  controllerRouteUuid
  angle
  statsAngle
  ascensionist_count
  difficulty
  quality_average
  stars
  difficulty_error
  mirrored
  benchmark_difficulty
  is_no_match
  characteristics
  userAscents
  userAttempts
  is_draft
  is_hidden
  created_at
  published_at
  framesCount
  framesPace
  boardseshDifficulty
  boardseshConfidence
  compatibleSizeIds
  missingHoldCount
`;

export const SEARCH_CLIMBS = gql`
  query SearchClimbs($input: ClimbSearchInput!) {
    searchClimbs(input: $input) {
      climbs {
        ${CLIMB_SEARCH_FIELDS}
      }
      hasMore
    }
  }
`;

/** Keep catalogue fixture hashes stable; only spray detail reads carry a wall capability. */
export const GET_SPRAY_CLIMB = gql`
  query GetSprayClimb(
    $boardName: String!
    $layoutId: Int!
    $sizeId: Int!
    $setIds: String!
    $angle: Int!
    $climbUuid: ID!
    $sprayWallUuid: String
  ) {
    climb(
      boardName: $boardName
      layoutId: $layoutId
      sizeId: $sizeId
      setIds: $setIds
      angle: $angle
      climbUuid: $climbUuid
      sprayWallUuid: $sprayWallUuid
    ) {
      ${CLIMB_DETAIL_FIELDS}
    }
  }
`;

export type SearchClimbsQueryVariables = {
  input: ClimbSearchInput;
};

export type SearchClimbsQueryResponse = {
  searchClimbs: {
    climbs: Climb[];
    hasMore: boolean;
  };
};

export const SEARCH_CLIMBS_COUNT = gql`
  query SearchClimbsCount($input: ClimbSearchInput!) {
    searchClimbs(input: $input) {
      totalCount
    }
  }
`;

export type SearchClimbsCountQueryResponse = {
  searchClimbs: {
    totalCount: number;
  };
};

export const GET_CLIMB = gql`
  query GetClimb(
    $boardName: String!
    $layoutId: Int!
    $sizeId: Int!
    $setIds: String!
    $angle: Int!
    $climbUuid: ID!
  ) {
    climb(
      boardName: $boardName
      layoutId: $layoutId
      sizeId: $sizeId
      setIds: $setIds
      angle: $angle
      climbUuid: $climbUuid
    ) {
      ${CLIMB_DETAIL_FIELDS}
    }
  }
`;

export type GetClimbQueryVariables = {
  sprayWallUuid?: string;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  climbUuid: string;
};

export type GetClimbQueryResponse = {
  climb: Climb | null;
};
