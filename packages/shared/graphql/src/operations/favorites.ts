import { gql } from 'graphql-request';

export const GET_FAVORITES = gql`
  query Favorites($boardName: String!, $climbUuids: [String!]!, $angle: Int!) {
    favorites(boardName: $boardName, climbUuids: $climbUuids, angle: $angle)
  }
`;

export const TOGGLE_FAVORITE = gql`
  mutation ToggleFavorite($input: ToggleFavoriteInput!) {
    toggleFavorite(input: $input) {
      favorited
    }
  }
`;

/** The two one-way writes. A repeat of either changes nothing, so a lost answer can be asked for again. */
export const ADD_FAVORITE = gql`
  mutation AddFavorite($input: AddFavoriteInput!) {
    addFavorite(input: $input)
  }
`;

export const REMOVE_FAVORITE = gql`
  mutation RemoveFavorite($input: RemoveFavoriteInput!) {
    removeFavorite(input: $input)
  }
`;

export type AddFavoriteMutationVariables = { input: { boardName: string; climbUuid: string; angle: number } };
export type AddFavoriteMutationResponse = { addFavorite: boolean };
export type RemoveFavoriteMutationVariables = { input: { boardName: string; climbUuid: string } };
export type RemoveFavoriteMutationResponse = { removeFavorite: boolean };

// Type for the favorites query variables
export type FavoritesQueryVariables = {
  boardName: string;
  climbUuids: string[];
  angle: number;
};

// Type for the favorites query response
export type FavoritesQueryResponse = {
  favorites: string[];
};

// Type for the toggle favorite mutation variables
export type ToggleFavoriteMutationVariables = {
  input: {
    boardName: string;
    climbUuid: string;
    angle: number;
  };
};

// Type for the toggle favorite mutation response
export type ToggleFavoriteMutationResponse = {
  toggleFavorite: {
    favorited: boolean;
  };
};

// Get user favorites counts per board
export const GET_USER_FAVORITES_COUNTS = gql`
  query UserFavoritesCounts {
    userFavoritesCounts {
      boardName
      count
    }
  }
`;

export type FavoritesCount = {
  boardName: string;
  count: number;
};

export type UserFavoritesCountsQueryResponse = {
  userFavoritesCounts: FavoritesCount[];
};

// Get active boards for the current user
export const GET_USER_ACTIVE_BOARDS = gql`
  query UserActiveBoards {
    userActiveBoards
  }
`;

export type UserActiveBoardsQueryResponse = {
  userActiveBoards: string[];
};

// Get user's favorite climbs with full data
export const GET_USER_FAVORITE_CLIMBS = gql`
  query GetUserFavoriteClimbs($input: GetUserFavoriteClimbsInput!) {
    userFavoriteClimbs(input: $input) {
      climbs {
        uuid
        layoutId
        setter_username
        name
        description
        frames
        framesCount
        framesPace
        controllerRouteUuid
        angle
        ascensionist_count
        difficulty
        quality_average
        stars
        difficulty_error
        benchmark_difficulty
        boardseshDifficulty
        boardseshConfidence
        compatibleSizeIds
        characteristics
        is_no_match
      }
      totalCount
      hasMore
    }
  }
`;

export type GetUserFavoriteClimbsInput = {
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  page?: number;
  pageSize?: number;
};

export type GetUserFavoriteClimbsQueryVariables = {
  input: GetUserFavoriteClimbsInput;
};

export type UserFavoriteClimbsResult = {
  climbs: Array<{
    uuid: string;
    layoutId?: number | null;
    setter_username: string;
    name: string;
    description: string;
    frames: string;
    framesCount?: number | null;
    framesPace?: number | null;
    controllerRouteUuid?: string | null;
    angle: number;
    ascensionist_count: number;
    difficulty: string;
    quality_average: string;
    stars: number;
    difficulty_error: string;
    benchmark_difficulty: string | null;
    boardseshDifficulty?: number | null;
    boardseshConfidence?: string | null;
    compatibleSizeIds?: number[] | null;
    characteristics?: string[] | null;
    is_no_match?: boolean | null;
  }>;
  totalCount: number;
  hasMore: boolean;
};

export type GetUserFavoriteClimbsQueryResponse = {
  userFavoriteClimbs: UserFavoriteClimbsResult;
};
