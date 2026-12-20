import 'server-only';
import { cache } from 'react';
import { executeAuthenticatedGraphQL } from './server-graphql';

type ProfileResponse = {
  publicProfile: {
    id: string;
    displayName: string | null;
    avatarUrl: string | null;
    instagramUrl: string | null;
    followerCount: number;
    followingCount: number;
    isFollowedByMe: boolean;
    isPrivate: boolean;
    canViewActivity: boolean;
  } | null;
};

async function readProfile(userId: string, authToken?: string) {
  const { publicProfile: profile } = await executeAuthenticatedGraphQL<ProfileResponse>(
    `
    query WebProfile($userId: ID!) {
      publicProfile(userId: $userId) {
        id displayName avatarUrl instagramUrl followerCount followingCount
        isFollowedByMe isPrivate canViewActivity
      }
    }`,
    { userId },
    authToken,
  );
  return profile;
}

// Share the anonymous backend read between metadata and the page for this
// render only. Viewer permissions and local account fields stay separate.
const readAnonymousProfile = cache((userId: string) => readProfile(userId));

export function getWebProfile(userId: string, authToken?: string) {
  return authToken ? readProfile(userId, authToken) : readAnonymousProfile(userId);
}
