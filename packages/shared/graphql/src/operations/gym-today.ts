import { gql } from 'graphql-request';

/**
 * Who climbed at a gym in the last 24 hours
 * (docs/analytics/gym-reporting.md#climbed-here-today). `climbers` holds at most
 * 8 people this viewer may see by name, latest first; `climberCount` also counts
 * the ones who stay anonymous, so say "and N others" from the difference.
 */
export const GET_GYM_TODAY = gql`
  query GetGymToday($gymUuid: ID!) {
    gymToday(gymUuid: $gymUuid) {
      climberCount
      sendCount
      windowHours
      climbers {
        id
        displayName
        avatarUrl
      }
    }
  }
`;

export type GymTodayClimber = {
  id: string;
  displayName?: string | null;
  avatarUrl?: string | null;
};

export type GetGymTodayQueryVariables = {
  gymUuid: string;
};

export type GetGymTodayQueryResponse = {
  gymToday: {
    climberCount: number;
    sendCount: number;
    windowHours: number;
    climbers: GymTodayClimber[];
  };
};
