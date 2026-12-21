import { gql } from 'graphql-request';
import type { Tick, GetTicksInput, ClimbOpinion } from '@boardsesh/shared-schema';

export const GET_MY_CLIMB_OPINION = gql`
  query GetMyClimbOpinion($boardType: String!, $climbUuid: String!, $angle: Int!) {
    getMyClimbOpinion(boardType: $boardType, climbUuid: $climbUuid, angle: $angle) {
      boardType
      climbUuid
      angle
      quality
      difficulty
      ratingUpdatedAt
      difficultyUpdatedAt
      updatedAt
    }
  }
`;

export type GetMyClimbOpinionQueryVariables = Pick<ClimbOpinion, 'boardType' | 'climbUuid' | 'angle'>;

export type GetMyClimbOpinionQueryResponse = {
  getMyClimbOpinion: ClimbOpinion | null;
};

export const GET_TICKS = gql`
  query GetTicks($input: GetTicksInput!) {
    ticks(input: $input) {
      uuid
      climbUuid
      angle
      isMirror
      status
      attemptCount
      quality
      currentOpinion {
        boardType
        climbUuid
        angle
        quality
        difficulty
        ratingUpdatedAt
        difficultyUpdatedAt
        updatedAt
      }
      effectiveQuality
      difficulty
      boardseshDifficulty
      boardseshConfidence
      isBenchmark
      comment
      climbedAt
      upvotes
      downvotes
      commentCount
    }
  }
`;

type TickFromGetTicks = Pick<
  Tick,
  | 'uuid'
  | 'climbUuid'
  | 'angle'
  | 'isMirror'
  | 'status'
  | 'attemptCount'
  | 'currentOpinion'
  | 'quality'
  | 'effectiveQuality'
  | 'difficulty'
  | 'boardseshDifficulty'
  | 'boardseshConfidence'
  | 'isBenchmark'
  | 'comment'
  | 'climbedAt'
  | 'upvotes'
  | 'downvotes'
  | 'commentCount'
>;

export type GetTicksQueryVariables = {
  input: GetTicksInput;
};

export type GetTicksQueryResponse = {
  ticks: TickFromGetTicks[];
};
