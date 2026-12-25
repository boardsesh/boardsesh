import { gql } from 'graphql-request';
import type { PublicUserProfile } from '@boardsesh/shared-schema';

/**
 * A climber's public profile: name, avatar, follow counts and whether you
 * follow them, plus their rung and lifetime contribution points (#8409), null
 * whenever the server does not show them to you
 * (docs/product/contribution-points.md, "Public rung").
 */
export const GET_PUBLIC_PROFILE = gql`
  query GetPublicProfile($userId: ID!) {
    publicProfile(userId: $userId) {
      id
      displayName
      avatarUrl
      instagramUrl
      followerCount
      followingCount
      isFollowedByMe
      contributionStanding {
        rung
        lifetimePoints
      }
    }
  }
`;

export type GetPublicProfileQueryVariables = {
  userId: string;
};

export type GetPublicProfileQueryResponse = {
  publicProfile: PublicUserProfile | null;
};
