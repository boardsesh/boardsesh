import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import { inArray, like, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { schema as executableSchema } from '../graphql/index';

// ---------------------------------------------------------------------------
// Save + credit (#8387 slice 2), against a real database through the whole
// schema, so the batched field resolvers run the way the app reads them.
// ---------------------------------------------------------------------------

const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

const OWNER = 'save-credit-owner';
const SAVER = 'save-credit-saver';
const OTHER_SAVER = 'save-credit-other-saver';
const PRIVATE_OWNER = 'save-credit-private-owner';
const FOLLOWER = 'save-credit-follower';
const STRANGER = 'save-credit-stranger';
const USERS = [OWNER, SAVER, OTHER_SAVER, PRIVATE_OWNER, FOLLOWER, STRANGER];
const PREFIX = 'save-credit-';

function viewer(userId: string | null): ConnectionContext {
  return {
    connectionId: `conn-${userId ?? 'anon'}`,
    isAuthenticated: userId !== null,
    userId,
    sessionId: null,
    controllerId: null,
    controllerApiKey: null,
  } as unknown as ConnectionContext;
}

async function run<TData>(
  source: string,
  variableValues: Record<string, unknown>,
  userId: string | null,
): Promise<TData> {
  const reply = await graphql({ schema: executableSchema, source, variableValues, contextValue: viewer(userId) });
  if (reply.errors?.length) {
    throw new Error(reply.errors.map((error) => error.message).join('; '));
  }
  return reply.data as TData;
}

async function runForErrors(source: string, variableValues: Record<string, unknown>, userId: string | null) {
  const reply = await graphql({ schema: executableSchema, source, variableValues, contextValue: viewer(userId) });
  return (reply.errors ?? []).map((error) => error.message);
}

type SeedPlaylist = {
  uuid: string;
  owner: string;
  isPublic?: boolean;
  boardType?: string;
  layoutId?: number | null;
  climbs?: number;
  createdAt?: Date;
};

async function seedPlaylist({
  uuid,
  owner,
  isPublic = true,
  boardType = 'kilter',
  layoutId = 1,
  climbs = 2,
  createdAt = new Date('2026-11-01T12:00:00Z'),
}: SeedPlaylist): Promise<bigint> {
  const [playlist] = await db
    .insert(dbSchema.playlists)
    .values({ uuid, boardType, layoutId, name: `Playlist ${uuid}`, isPublic, createdAt, updatedAt: createdAt })
    .returning({ id: dbSchema.playlists.id });
  await db.insert(dbSchema.playlistOwnership).values({ playlistId: playlist.id, userId: owner, role: 'owner' });
  for (let position = 0; position < climbs; position += 1) {
    await db
      .insert(dbSchema.playlistClimbs)
      .values({ playlistId: playlist.id, climbUuid: `${uuid}-climb-${position}`, angle: 40, position });
  }
  return playlist.id;
}

async function pin(userId: string, playlistId: bigint) {
  await db.insert(dbSchema.userPlaylistPins).values({ userId, playlistId });
}

async function follow(userId: string, playlistUuid: string) {
  await db.insert(dbSchema.playlistFollows).values({ followerId: userId, playlistUuid });
}

beforeEach(async () => {
  await db.delete(dbSchema.playlistFollows).where(like(dbSchema.playlistFollows.playlistUuid, `${PREFIX}%`));
  await db.delete(dbSchema.playlists).where(like(dbSchema.playlists.uuid, `${PREFIX}%`));
  await db.delete(dbSchema.contentPrivacy).where(like(dbSchema.contentPrivacy.entityId, `${PREFIX}%`));
  await db.delete(dbSchema.userProfiles).where(inArray(dbSchema.userProfiles.userId, USERS));
  await db.delete(dbSchema.userFollows).where(inArray(dbSchema.userFollows.followerId, USERS));
  for (const userId of USERS) {
    await db
      .insert(dbSchema.users)
      .values({ id: userId, email: `${userId}@test.com`, name: `${userId} account` })
      .onConflictDoNothing();
  }
  await db.insert(dbSchema.userProfiles).values([
    { userId: OWNER, displayName: 'Sam', avatarUrl: 'https://example.test/sam.png' },
    { userId: PRIVATE_OWNER, displayName: 'Private Pat', isPrivate: true },
  ]);
});

const PLAYLIST_SAVES = /* GraphQL */ `
  query PlaylistSaves($id: ID!) {
    playlist(playlistId: $id) {
      uuid
      saveCount
      isSavedByMe
      isPinnedByMe
      isFollowedByMe
      creator {
        userId
        displayName
        avatarUrl
      }
    }
  }
`;

const SAVE = /* GraphQL */ `
  mutation Save($uuid: ID!) {
    savePlaylist(input: { playlistUuid: $uuid })
  }
`;

const UNSAVE = /* GraphQL */ `
  mutation Unsave($uuid: ID!) {
    unsavePlaylist(input: { playlistUuid: $uuid })
  }
`;

type PlaylistSavesReply = {
  playlist: {
    uuid: string;
    saveCount: number;
    isSavedByMe: boolean;
    isPinnedByMe: boolean;
    isFollowedByMe: boolean;
    creator: { userId: string; displayName: string; avatarUrl: string | null } | null;
  } | null;
};

describe('Save and saveCount', () => {
  it('counts distinct savers other than the owner, pin or follow, each once', async () => {
    const uuid = `${PREFIX}counted`;
    const playlistId = await seedPlaylist({ uuid, owner: OWNER });
    // The owner pinning their own list is not a save by someone else.
    await pin(OWNER, playlistId);
    await follow(OWNER, uuid);
    // One climber who did both counts once; a legacy follow alone counts.
    await pin(SAVER, playlistId);
    await follow(SAVER, uuid);
    await follow(OTHER_SAVER, uuid);

    const reply = await run<PlaylistSavesReply>(PLAYLIST_SAVES, { id: uuid }, STRANGER);
    expect(reply.playlist?.saveCount).toBe(2);
    expect(reply.playlist?.isSavedByMe).toBe(false);
    expect(reply.playlist?.creator).toEqual({
      userId: OWNER,
      displayName: 'Sam',
      avatarUrl: 'https://example.test/sam.png',
    });
  });

  it('Save writes a pin, Unsave removes the pin and any legacy follow, both idempotent', async () => {
    const uuid = `${PREFIX}save-unsave`;
    await seedPlaylist({ uuid, owner: OWNER });
    await follow(SAVER, uuid);

    await run(SAVE, { uuid }, SAVER);
    await run(SAVE, { uuid }, SAVER);
    let reply = await run<PlaylistSavesReply>(PLAYLIST_SAVES, { id: uuid }, SAVER);
    expect(reply.playlist).toMatchObject({ saveCount: 1, isSavedByMe: true, isPinnedByMe: true, isFollowedByMe: true });

    await run(UNSAVE, { uuid }, SAVER);
    await run(UNSAVE, { uuid }, SAVER);
    reply = await run<PlaylistSavesReply>(PLAYLIST_SAVES, { id: uuid }, SAVER);
    expect(reply.playlist).toMatchObject({
      saveCount: 0,
      isSavedByMe: false,
      isPinnedByMe: false,
      isFollowedByMe: false,
    });
  });

  it("refuses to save someone else's private playlist, but always lets a climber unsave", async () => {
    const uuid = `${PREFIX}private`;
    const playlistId = await seedPlaylist({ uuid, owner: OWNER, isPublic: false });
    expect(await runForErrors(SAVE, { uuid }, SAVER)).toEqual(['Playlist not found or access denied']);

    // A save from before the owner made it private can still be let go.
    await pin(SAVER, playlistId);
    await run(UNSAVE, { uuid }, SAVER);
    const pins = await db.execute(
      sql`SELECT count(*)::int AS count FROM user_playlist_pins WHERE playlist_id = ${playlistId}`,
    );
    expect(Array.from(pins as Iterable<{ count: number }>)[0].count).toBe(0);
  });

  it('requires sign-in to save', async () => {
    const errors = await runForErrors(SAVE, { uuid: `${PREFIX}anything` }, null);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^Authentication required/);
  });
});

const DISCOVER = /* GraphQL */ `
  query Discover($input: DiscoverPlaylistsInput!) {
    discoverPlaylists(input: $input) {
      playlists {
        uuid
        creatorName
        saveCount
        creator {
          userId
          displayName
          avatarUrl
        }
      }
    }
  }
`;

type DiscoverReply = {
  discoverPlaylists: {
    playlists: Array<{
      uuid: string;
      creatorName: string;
      saveCount: number;
      creator: { userId: string; displayName: string; avatarUrl: string | null };
    }>;
  };
};

describe('DiscoverablePlaylist credit and the popular sort', () => {
  it('credits the creator and sorts popular by saveCount, ignoring the owner’s own pins', async () => {
    const quiet = await seedPlaylist({ uuid: `${PREFIX}quiet`, owner: OWNER, boardType: 'tension', climbs: 5 });
    const loved = await seedPlaylist({ uuid: `${PREFIX}loved`, owner: SAVER, boardType: 'tension', climbs: 2 });
    // The owner pinning their own list must not lift it.
    await pin(OWNER, quiet);
    await pin(OTHER_SAVER, loved);
    await follow(STRANGER, `${PREFIX}loved`);

    const reply = await run<DiscoverReply>(
      DISCOVER,
      { input: { boardType: 'tension', sortBy: 'popular', creatorIds: [OWNER, SAVER] } },
      null,
    );
    expect(reply.discoverPlaylists.playlists.map((playlist) => [playlist.uuid, playlist.saveCount])).toEqual([
      [`${PREFIX}loved`, 2],
      [`${PREFIX}quiet`, 0],
    ]);
    const quietRow = reply.discoverPlaylists.playlists[1];
    expect(quietRow.creator).toEqual({
      userId: OWNER,
      displayName: 'Sam',
      avatarUrl: 'https://example.test/sam.png',
    });
    // The creator without a profile falls back to the account name.
    expect(reply.discoverPlaylists.playlists[0].creator).toEqual({
      userId: SAVER,
      displayName: `${SAVER} account`,
      avatarUrl: null,
    });
    // `creatorName`, which installed apps read, names them the same way.
    expect(reply.discoverPlaylists.playlists.map((playlist) => playlist.creatorName)).toEqual([
      `${SAVER} account`,
      'Sam',
    ]);
  });

  it('names a creator by their public display name everywhere, never the account name behind it', async () => {
    await db
      .insert(dbSchema.userProfiles)
      .values({ userId: OTHER_SAVER, displayName: '' })
      .onConflictDoUpdate({ target: dbSchema.userProfiles.userId, set: { displayName: '' } });
    await seedPlaylist({ uuid: `${PREFIX}named`, owner: OWNER, boardType: 'tension' });
    await seedPlaylist({ uuid: `${PREFIX}blank-name`, owner: OTHER_SAVER, boardType: 'tension' });

    const discovered = await run<DiscoverReply>(
      DISCOVER,
      { input: { boardType: 'tension', creatorIds: [OWNER, OTHER_SAVER] } },
      null,
    );
    const names = new Map(
      discovered.discoverPlaylists.playlists.map((playlist) => [
        playlist.uuid,
        [playlist.creatorName, playlist.creator.displayName],
      ]),
    );
    expect(names.get(`${PREFIX}named`)).toEqual(['Sam', 'Sam']);
    // An empty display name falls through to the account name, as `||` does.
    expect(names.get(`${PREFIX}blank-name`)).toEqual([`${OTHER_SAVER} account`, `${OTHER_SAVER} account`]);

    const searched = await run<{ searchPlaylists: { playlists: Array<{ uuid: string; creatorName: string }> } }>(
      `query Search($input: SearchPlaylistsInput!) { searchPlaylists(input: $input) { playlists { uuid creatorName } } }`,
      { input: { query: `${PREFIX}named`, boardType: 'tension' } },
      null,
    );
    expect(searched.searchPlaylists.playlists).toEqual([{ uuid: `${PREFIX}named`, creatorName: 'Sam' }]);

    const CREATORS = `query Creators($input: GetPlaylistCreatorsInput!) {
      playlistCreators(input: $input) { userId displayName playlistCount }
    }`;
    type CreatorsReply = { playlistCreators: Array<{ userId: string; displayName: string; playlistCount: number }> };
    const byDisplayName = await run<CreatorsReply>(
      CREATORS,
      { input: { boardType: 'tension', layoutId: 1, searchQuery: 'Sam' } },
      null,
    );
    expect(byDisplayName.playlistCreators.filter((creator) => USERS.includes(creator.userId))).toEqual([
      { userId: OWNER, displayName: 'Sam', playlistCount: 1 },
    ]);
    // Typing the account name still finds them, and the row still shows the public name.
    const byAccountName = await run<CreatorsReply>(
      CREATORS,
      { input: { boardType: 'tension', layoutId: 1, searchQuery: `${OWNER} account` } },
      null,
    );
    expect(byAccountName.playlistCreators).toEqual([{ userId: OWNER, displayName: 'Sam', playlistCount: 1 }]);
  });
});

const LIBRARY = /* GraphQL */ `
  query Library($input: GetAllUserPlaylistsInput!) {
    allUserPlaylists(input: $input) {
      totalCount
      hasMore
      otherBoardsCount
      playlists {
        uuid
        userRole
        isSavedByMe
        creator {
          userId
        }
      }
    }
  }
`;

type LibraryReply = {
  allUserPlaylists: {
    totalCount: number;
    hasMore: boolean;
    otherBoardsCount: number | null;
    playlists: Array<{ uuid: string; userRole: string | null; isSavedByMe: boolean; creator: { userId: string } }>;
  };
};

describe('allUserPlaylists source', () => {
  async function seedLibrary() {
    const kilterPin = await seedPlaylist({ uuid: `${PREFIX}lib-kilter-pin`, owner: OWNER });
    await seedPlaylist({ uuid: `${PREFIX}lib-tension-follow`, owner: OWNER, boardType: 'tension' });
    const gonePrivate = await seedPlaylist({ uuid: `${PREFIX}lib-gone-private`, owner: OWNER, isPublic: false });
    const ownPinned = await seedPlaylist({ uuid: `${PREFIX}lib-own-pinned`, owner: SAVER, isPublic: false });
    await seedPlaylist({ uuid: `${PREFIX}lib-own-unpinned`, owner: SAVER, boardType: 'tension' });
    await seedPlaylist({ uuid: `${PREFIX}lib-not-saved`, owner: OWNER });

    await db.insert(dbSchema.userPlaylistPins).values([
      { userId: SAVER, playlistId: kilterPin, createdAt: new Date('2026-11-03T00:00:00Z') },
      { userId: SAVER, playlistId: gonePrivate, createdAt: new Date('2026-11-04T00:00:00Z') },
      { userId: SAVER, playlistId: ownPinned, createdAt: new Date('2026-11-01T00:00:00Z') },
    ]);
    await db.insert(dbSchema.playlistFollows).values({
      followerId: SAVER,
      playlistUuid: `${PREFIX}lib-tension-follow`,
      createdAt: new Date('2026-11-02T00:00:00Z'),
    });
  }

  it('keeps OWNED as the default', async () => {
    await seedLibrary();
    const reply = await run<LibraryReply>(LIBRARY, { input: {} }, SAVER);
    expect(reply.allUserPlaylists.playlists.map((playlist) => playlist.uuid).sort()).toEqual([
      `${PREFIX}lib-own-pinned`,
      `${PREFIX}lib-own-unpinned`,
    ]);
    expect(reply.allUserPlaylists.otherBoardsCount).toBeNull();
  });

  it('lists pins and legacy follows from every board, newest save first, and drops ones gone private', async () => {
    await seedLibrary();
    const reply = await run<LibraryReply>(LIBRARY, { input: { source: 'SAVED' } }, SAVER);
    expect(reply.allUserPlaylists.playlists.map((playlist) => playlist.uuid)).toEqual([
      `${PREFIX}lib-kilter-pin`,
      `${PREFIX}lib-tension-follow`,
      `${PREFIX}lib-own-pinned`,
    ]);
    expect(reply.allUserPlaylists.totalCount).toBe(3);
    expect(reply.allUserPlaylists.playlists.every((playlist) => playlist.isSavedByMe)).toBe(true);
    expect(reply.allUserPlaylists.playlists.map((playlist) => playlist.userRole)).toEqual([
      'viewer',
      'viewer',
      'owner',
    ]);
    expect(reply.allUserPlaylists.playlists[0].creator.userId).toBe(OWNER);
  });

  it('says how many saved playlists a board filter left out', async () => {
    await seedLibrary();
    const reply = await run<LibraryReply>(LIBRARY, { input: { source: 'SAVED', boardType: 'kilter' } }, SAVER);
    expect(reply.allUserPlaylists.playlists.map((playlist) => playlist.uuid)).toEqual([
      `${PREFIX}lib-kilter-pin`,
      `${PREFIX}lib-own-pinned`,
    ]);
    expect(reply.allUserPlaylists.otherBoardsCount).toBe(1);
  });

  it('ALL is owned plus saved, once each', async () => {
    await seedLibrary();
    const reply = await run<LibraryReply>(LIBRARY, { input: { source: 'ALL', pageSize: 2 } }, SAVER);
    expect(reply.allUserPlaylists.totalCount).toBe(4);
    expect(reply.allUserPlaylists.hasMore).toBe(true);
    const all = await run<LibraryReply>(LIBRARY, { input: { source: 'ALL' } }, SAVER);
    expect(all.allUserPlaylists.playlists.map((playlist) => playlist.uuid).sort()).toEqual([
      `${PREFIX}lib-kilter-pin`,
      `${PREFIX}lib-own-pinned`,
      `${PREFIX}lib-own-unpinned`,
      `${PREFIX}lib-tension-follow`,
    ]);
  });

  it("never lists another climber's saves", async () => {
    await seedLibrary();
    const reply = await run<LibraryReply>(LIBRARY, { input: { source: 'SAVED' } }, STRANGER);
    expect(reply.allUserPlaylists.totalCount).toBe(0);
  });

  it('drops a followers-only playlist for a non-follower, and one whose owner went private since the save', async () => {
    const followersOnly = `${PREFIX}lib-followers-only`;
    const followersOnlyId = await seedPlaylist({ uuid: followersOnly, owner: OWNER, isPublic: false });
    await db
      .insert(dbSchema.contentPrivacy)
      .values({ entityType: 'playlist', entityId: followersOnly, ownerId: OWNER, audience: 'followers' });
    // Saved while the account was public; the account has gone private since.
    const patPublicId = await seedPlaylist({ uuid: `${PREFIX}lib-pat-public`, owner: PRIVATE_OWNER });
    await db.insert(dbSchema.userPlaylistPins).values([
      { userId: STRANGER, playlistId: followersOnlyId },
      { userId: STRANGER, playlistId: patPublicId },
      { userId: FOLLOWER, playlistId: followersOnlyId },
      { userId: FOLLOWER, playlistId: patPublicId },
    ]);
    await db.insert(dbSchema.userFollows).values([
      { followerId: FOLLOWER, followingId: OWNER },
      { followerId: FOLLOWER, followingId: PRIVATE_OWNER },
    ]);

    const asStranger = await run<LibraryReply>(LIBRARY, { input: { source: 'SAVED' } }, STRANGER);
    expect(asStranger.allUserPlaylists).toMatchObject({ totalCount: 0, playlists: [] });
    expect(await runForErrors(SAVE, { uuid: followersOnly }, STRANGER)).toEqual([
      'Playlist not found or access denied',
    ]);

    const asFollower = await run<LibraryReply>(LIBRARY, { input: { source: 'SAVED' } }, FOLLOWER);
    expect(asFollower.allUserPlaylists.playlists.map((playlist) => playlist.uuid).sort()).toEqual([
      followersOnly,
      `${PREFIX}lib-pat-public`,
    ]);
  });
});

const PUBLIC_PLAYLISTS = /* GraphQL */ `
  query UserPublicPlaylists($input: UserPublicPlaylistsInput!) {
    userPublicPlaylists(input: $input) {
      totalCount
      hasMore
      playlists {
        uuid
        boardType
        creator {
          userId
          displayName
        }
      }
    }
  }
`;

type PublicPlaylistsReply = {
  userPublicPlaylists: {
    totalCount: number;
    hasMore: boolean;
    playlists: Array<{ uuid: string; boardType: string; creator: { userId: string; displayName: string } }>;
  };
};

describe('userPublicPlaylists', () => {
  it("lists a climber's public playlists from every board, never a private or empty one", async () => {
    await seedPlaylist({ uuid: `${PREFIX}pub-kilter`, owner: OWNER, createdAt: new Date('2026-11-02T00:00:00Z') });
    await seedPlaylist({
      uuid: `${PREFIX}pub-moon`,
      owner: OWNER,
      boardType: 'moonboard',
      createdAt: new Date('2026-11-03T00:00:00Z'),
    });
    await seedPlaylist({ uuid: `${PREFIX}pub-private`, owner: OWNER, isPublic: false });
    await seedPlaylist({ uuid: `${PREFIX}pub-empty`, owner: OWNER, climbs: 0 });
    await seedPlaylist({ uuid: `${PREFIX}pub-someone-else`, owner: SAVER });

    const reply = await run<PublicPlaylistsReply>(PUBLIC_PLAYLISTS, { input: { userId: OWNER } }, STRANGER);
    expect(reply.userPublicPlaylists.playlists.map((playlist) => playlist.uuid)).toEqual([
      `${PREFIX}pub-moon`,
      `${PREFIX}pub-kilter`,
    ]);
    expect(reply.userPublicPlaylists.totalCount).toBe(2);
    expect(reply.userPublicPlaylists.playlists[0].creator).toEqual({ userId: OWNER, displayName: 'Sam' });

    // Even the owner gets only the public ones: this is their public shelf.
    const own = await run<PublicPlaylistsReply>(PUBLIC_PLAYLISTS, { input: { userId: OWNER } }, OWNER);
    expect(own.userPublicPlaylists.totalCount).toBe(2);

    const kilterOnly = await run<PublicPlaylistsReply>(
      PUBLIC_PLAYLISTS,
      { input: { userId: OWNER, boardType: 'kilter' } },
      null,
    );
    expect(kilterOnly.userPublicPlaylists.playlists.map((playlist) => playlist.uuid)).toEqual([`${PREFIX}pub-kilter`]);
  });

  it('shows a private account’s playlists only to approved followers and the owner', async () => {
    await seedPlaylist({ uuid: `${PREFIX}pat-public`, owner: PRIVATE_OWNER });
    await db.insert(dbSchema.userFollows).values({ followerId: FOLLOWER, followingId: PRIVATE_OWNER });

    const asStranger = await run<PublicPlaylistsReply>(
      PUBLIC_PLAYLISTS,
      { input: { userId: PRIVATE_OWNER } },
      STRANGER,
    );
    expect(asStranger.userPublicPlaylists).toMatchObject({ totalCount: 0, playlists: [] });
    const signedOut = await run<PublicPlaylistsReply>(PUBLIC_PLAYLISTS, { input: { userId: PRIVATE_OWNER } }, null);
    expect(signedOut.userPublicPlaylists.totalCount).toBe(0);

    const asFollower = await run<PublicPlaylistsReply>(
      PUBLIC_PLAYLISTS,
      { input: { userId: PRIVATE_OWNER } },
      FOLLOWER,
    );
    expect(asFollower.userPublicPlaylists.playlists.map((playlist) => playlist.uuid)).toEqual([`${PREFIX}pat-public`]);
    const asOwner = await run<PublicPlaylistsReply>(
      PUBLIC_PLAYLISTS,
      { input: { userId: PRIVATE_OWNER } },
      PRIVATE_OWNER,
    );
    expect(asOwner.userPublicPlaylists.totalCount).toBe(1);
  });
});
