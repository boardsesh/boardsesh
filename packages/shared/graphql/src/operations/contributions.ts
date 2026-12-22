import { gql } from 'graphql-request';
import type { ContributionHistoryPage, ContributionStanding as ContributionStandingFields } from '../generated/graphql';

export type {
  ContributionClimbSummary,
  ContributionHistoryGroup,
  ContributionHistoryPage,
  ContributionHistoryReason,
  ContributionKindGroup,
} from '../generated/graphql';

/**
 * What GET_MY_CONTRIBUTION_STANDING selects. `shownOnProfile` is left out
 * until the app reads it: an installed bundle asking for it would fail against
 * a server from before the field.
 */
export type ContributionStanding = Omit<ContributionStandingFields, 'shownOnProfile'>;

/**
 * The signed-in climber's contribution points and rung (#8409,
 * docs/product/contribution-points.md). Null when signed out or while the
 * `contribution-points` server flag is off: the app then shows no way in.
 */
export const GET_MY_CONTRIBUTION_STANDING = gql`
  query GetMyContributionStanding {
    myContributionStanding {
      lifetimePoints
      climbingPoints
      settingPoints
      helpPoints
      communityPoints
      pointsThisMonth
      rung
      rungFloor
      nextRungAt
    }
  }
`;

export type GetMyContributionStandingQueryResponse = {
  myContributionStanding: ContributionStanding | null;
};

/**
 * One page of the climber's own points history, newest period first. A cursor
 * the server can't read is refused with BAD_USER_INPUT: start again from the
 * first page.
 */
export const GET_MY_CONTRIBUTION_HISTORY = gql`
  query GetMyContributionHistory($first: Int, $after: String) {
    myContributionHistory(first: $first, after: $after) {
      groups {
        period
        periodKind
        kind
        climb {
          uuid
          boardType
          name
          frames
          layoutId
        }
        unreadableClimb
        boardType
        angle
        count
        points
        revoked
        revokeReason
      }
      cursor
      hasMore
    }
  }
`;

export type GetMyContributionHistoryQueryVariables = { first?: number; after?: string | null };
export type GetMyContributionHistoryQueryResponse = {
  myContributionHistory: ContributionHistoryPage | null;
};
