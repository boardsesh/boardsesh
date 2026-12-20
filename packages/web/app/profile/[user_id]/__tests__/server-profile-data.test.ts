import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const controls = vi.hoisted(() => ({
  token: vi.fn(),
  query: vi.fn(),
  mappings: vi.fn(),
  database: vi.fn(),
  reads: new Map<string, Promise<unknown>>(),
}));
vi.mock('server-only', () => ({}));
vi.mock('react', () => ({
  cache: (read: (userId: string) => Promise<unknown>) => (userId: string) => {
    if (!controls.reads.has(userId)) {
      controls.reads.set(userId, read(userId));
    }
    return controls.reads.get(userId);
  },
}));
vi.mock('@/app/lib/auth/server-auth', () => ({ getServerAuthToken: controls.token }));
vi.mock('@/app/lib/graphql/server-graphql', () => ({ executeAuthenticatedGraphQL: controls.query }));
vi.mock('@/app/lib/auth/user-board-mappings', () => ({ getUserBoardMappings: controls.mappings }));
vi.mock('@/app/lib/db/db', () => ({ getDb: controls.database }));

import { getProfileData } from '../server-profile-data';
import { getWebProfile } from '@/app/lib/graphql/profile-request.server';

const publicProfile = {
  id: 'profile-owner',
  displayName: 'Public climber name',
  avatarUrl: null,
  instagramUrl: 'https://instagram.com/public-climber',
  followerCount: 5,
  followingCount: 3,
  isFollowedByMe: false,
  isPrivate: false,
  canViewActivity: true,
};
beforeEach(() => {
  vi.clearAllMocks();
  controls.reads.clear();
  controls.token.mockResolvedValue('legacy-viewer-token');
  controls.query.mockResolvedValue({ publicProfile });
  controls.mappings.mockResolvedValue([{ boardType: 'kilter', boardUsername: 'PRIVATE_MAPPING' }]);
  controls.database.mockImplementation(() => ({
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [{ email: 'PRIVATE_EMAIL' }] }) }),
    }),
  }));
});

describe('independent public profile read', () => {
  it('shares only the anonymous profile read within one render and omits unused board mappings', async () => {
    const [preview, page] = await Promise.all([
      getWebProfile('profile-owner'),
      getProfileData('profile-owner', undefined, { authToken: undefined, includeBoardMappings: false }),
    ]);
    expect(preview).toEqual(publicProfile);
    expect(page).toMatchObject({ name: publicProfile.displayName, credentials: [] });
    expect(controls.query).toHaveBeenCalledTimes(1);
    expect(controls.mappings).not.toHaveBeenCalled();
    expect(controls.database).not.toHaveBeenCalled();

    await getWebProfile('another-owner');
    controls.reads.clear();
    await getWebProfile('profile-owner');
    expect(controls.query).toHaveBeenCalledTimes(3);
  });

  it('keeps signed-in reads separate from the preview and preserves mappings for smart cards', async () => {
    await getWebProfile('profile-owner');
    const options = { authToken: 'viewer', includeBoardMappings: false };
    await getProfileData('profile-owner', 'viewer', options);
    await getProfileData('profile-owner', 'viewer', options);
    expect(controls.query).toHaveBeenCalledTimes(3);
    expect(controls.mappings).not.toHaveBeenCalled();
    const card = await getProfileData('profile-owner', 'viewer');
    expect(card?.credentials).toEqual([{ boardType: 'kilter', auroraUsername: 'PRIVATE_MAPPING' }]);
  });

  it('publicOnly ignores both a supplied owner identity and bearer and never reads email or mappings', async () => {
    const result = await getProfileData('profile-owner', 'profile-owner', {
      authToken: 'unrelated-private-viewer-token',
      publicOnly: true,
    });
    expect(controls.query).toHaveBeenCalledWith(expect.any(String), { userId: 'profile-owner' }, undefined);
    expect(controls.token).not.toHaveBeenCalled();
    expect(controls.database).not.toHaveBeenCalled();
    expect(controls.mappings).not.toHaveBeenCalled();
    expect(result).toMatchObject({ name: 'Public climber name', credentials: [], email: undefined });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_EMAIL|PRIVATE_MAPPING|private-viewer-token/);
  });

  it('a supplied undefined token means an anonymous request rather than implicit credential lookup', async () => {
    await getProfileData('profile-owner', undefined, { authToken: undefined });
    expect(controls.query).toHaveBeenCalledWith(expect.any(String), { userId: 'profile-owner' }, undefined);
    expect(controls.token).not.toHaveBeenCalled();
  });

  it('omitting token options preserves legacy credential lookup, mappings and same-user email', async () => {
    const result = await getProfileData('profile-owner', 'profile-owner');
    expect(controls.token).toHaveBeenCalledTimes(1);
    expect(controls.query).toHaveBeenCalledWith(expect.any(String), { userId: 'profile-owner' }, 'legacy-viewer-token');
    expect(result).toMatchObject({
      email: 'PRIVATE_EMAIL',
      credentials: [{ boardType: 'kilter', auroraUsername: 'PRIVATE_MAPPING' }],
    });
  });

  it('uses an explicit token without substituting the current cookie', async () => {
    await getProfileData('profile-owner', 'different-viewer', { authToken: 'explicit-viewer-token' });
    expect(controls.query).toHaveBeenCalledWith(
      expect.any(String),
      { userId: 'profile-owner' },
      'explicit-viewer-token',
    );
    expect(controls.token).not.toHaveBeenCalled();
    expect(controls.database).not.toHaveBeenCalled();
  });

  it('does not invent a profile or read local private fields when the anonymous backend returns none', async () => {
    controls.query.mockResolvedValue({ publicProfile: null });
    expect(await getProfileData('missing-profile', undefined, { publicOnly: true })).toBeNull();
    expect(controls.database).not.toHaveBeenCalled();
    expect(controls.mappings).not.toHaveBeenCalled();
  });
});
