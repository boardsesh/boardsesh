import 'server-only';
import { getDb } from '@/app/lib/db/db';
import * as schema from '@/app/lib/db/schema';
import { eq } from 'drizzle-orm';
import { getUserBoardMappings } from '@/app/lib/auth/user-board-mappings';
import { getServerAuthToken } from '@/app/lib/auth/server-auth';
import { getWebProfile } from '@/app/lib/graphql/profile-request.server';
import type { UserProfile } from './utils/profile-constants';

export type ServerProfileDataOptions = {
  /** A supplied undefined explicitly selects an anonymous backend request. */
  readonly authToken?: string;
  /** Public server props never include local mappings or an owner's email. */
  readonly publicOnly?: boolean;
  /** Smart cards need mappings, but the profile page only uses the owner's. */
  readonly includeBoardMappings?: boolean;
};

export async function getProfileData(
  userId: string,
  viewerUserId?: string,
  options: ServerProfileDataOptions = {},
): Promise<UserProfile | null> {
  const publicOnly = options.publicOnly === true;
  const suppliedToken = options.authToken;
  let authToken: string | undefined;
  if (!publicOnly) {
    if (Object.hasOwn(options, 'authToken')) {
      authToken = suppliedToken;
    } else {
      authToken = await getServerAuthToken();
    }
  }
  const profile = await getWebProfile(userId, authToken);
  if (!profile) {
    return null;
  }
  const isOwnProfile = !publicOnly && viewerUserId === userId;
  const [mappings, users] = await Promise.all([
    !publicOnly && options.includeBoardMappings !== false && profile.canViewActivity
      ? getUserBoardMappings(userId)
      : Promise.resolve([]),
    isOwnProfile
      ? getDb().select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId)).limit(1)
      : Promise.resolve([]),
  ]);
  return {
    id: profile.id,
    email: isOwnProfile ? (users[0]?.email ?? '') : undefined,
    name: profile.displayName,
    image: profile.avatarUrl,
    profile: { displayName: profile.displayName, avatarUrl: profile.avatarUrl, instagramUrl: profile.instagramUrl },
    credentials: mappings.map((mapping) => ({
      boardType: mapping.boardType,
      auroraUsername: mapping.boardUsername || '',
    })),
    followerCount: profile.followerCount,
    followingCount: profile.followingCount,
    isFollowedByMe: profile.isFollowedByMe,
    isPrivate: profile.isPrivate,
    canViewActivity: profile.canViewActivity,
  };
}
