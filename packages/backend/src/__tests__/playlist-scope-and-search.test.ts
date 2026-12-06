import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import { inArray, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { schema as executableSchema } from '../graphql/index';

// ---------------------------------------------------------------------------
// Scope counts and search across boards (#8387 slices 1 and 3), against a real
// database through the whole schema.
// ---------------------------------------------------------------------------

const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

const VIEWER = 'scope-search-viewer';
const SAM = 'scope-search-sam';
const ALEX = 'scope-search-alex';
const PRIVATE_PAT = 'scope-search-pat';
const USERS = [VIEWER, SAM, ALEX, PRIVATE_PAT];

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
  if (reply.errors?.length) throw new Error(reply.errors.map((error) => error.message).join('; '));
  return reply.data as TData;
}

type SeedPlaylist = {
  uuid: string;
  owner: string;
  name?: string;
  isPublic?: boolean;
  boardType?: string;
  layoutId?: number | null;
  /** The majority layout of a layout-less playlist, as the summary job writes it. */
  summaryLayoutId?: number;
  climbs?: number;
  generated?: string;
  createdAt?: Date;
};

async function seedPlaylist({
  uuid,
  owner,
  name = `Playlist ${uuid}`,
  isPublic = true,
  boardType = 'kilter',
  layoutId = 1,
  summaryLayoutId,
  climbs = 2,
  generated,
  createdAt = new Date('2026-11-01T12:00:00Z'),
}: SeedPlaylist): Promise<bigint> {
  const [playlist] = await db
    .insert(dbSchema.playlists)
    .values({
      uuid,
      boardType,
      layoutId,
      name,
      isPublic,
      generatedRecommendation: generated ?? null,
      createdAt,
      updatedAt: createdAt,
    })
    .returning({ id: dbSchema.playlists.id });
  await db.insert(dbSchema.playlistOwnership).values({ playlistId: playlist.id, userId: owner, role: 'owner' });
  for (let position = 0; position < climbs; position += 1) {
    await db
      .insert(dbSchema.playlistClimbs)
      .values({ playlistId: playlist.id, climbUuid: `${uuid}-climb-${position}`, angle: 40, position });
  }
  if (summaryLayoutId != null) {
    await db.insert(dbSchema.playlistLayoutSummaries).values({
      playlistId: playlist.id,
      boardType,
      layoutId: summaryLayoutId,
      layoutClimbCount: climbs,
      catalogClimbCount: climbs,
    });
  }
  return playlist.id;
}

beforeEach(async () => {
  // Counts read every public playlist in the database, so this file owns the table.
  await db.execute(sql`TRUNCATE playlists, playlist_follows RESTART IDENTITY CASCADE`);
  await db.delete(dbSchema.userProfiles).where(inArray(dbSchema.userProfiles.userId, USERS));
  for (const userId of USERS) {
    await db
      .insert(dbSchema.users)
      .values({ id: userId, email: `${userId}@test.com`, name: `${userId} account` })
      .onConflictDoNothing();
  }
  await db.insert(dbSchema.userProfiles).values([
    { userId: SAM, displayName: 'Sam Crimps', avatarUrl: 'https://example.test/sam.png' },
    { userId: PRIVATE_PAT, displayName: 'Sam Private', isPrivate: true },
  ]);
});

const SCOPE_COUNTS = /* GraphQL */ `
  query Scope($input: PlaylistScopeCountsInput!) {
    playlistScopeCounts(input: $input) {
      boardType
      layoutId
      layoutCount
      boardTypeCount
      allBoardsCount
      otherLayouts {
        layoutId
        layoutName
        count
      }
    }
  }
`;

type ScopeReply = {
  playlistScopeCounts: {
    boardType: string;
    layoutId: number | null;
    layoutCount: number;
    boardTypeCount: number;
    allBoardsCount: number;
    otherLayouts: Array<{ layoutId: number; layoutName: string | null; count: number }>;
  };
};

describe('playlistScopeCounts', () => {
  async function seedScope() {
    await seedPlaylist({ uuid: 'scope-original-1', owner: SAM });
    await seedPlaylist({ uuid: 'scope-original-2', owner: ALEX });
    // A synced circuit with no layout of its own, mostly on Original.
    await seedPlaylist({ uuid: 'scope-circuit-original', owner: ALEX, layoutId: null, summaryLayoutId: 1 });
    // A circuit split across layouts: on the board type, on no layout.
    await seedPlaylist({ uuid: 'scope-circuit-split', owner: ALEX, layoutId: null });
    await seedPlaylist({ uuid: 'scope-homewall', owner: SAM, layoutId: 8 });
    await seedPlaylist({ uuid: 'scope-moon', owner: SAM, boardType: 'moonboard', layoutId: 2 });
    // Never counted: the viewer's own, private, empty, generated, a private account's.
    await seedPlaylist({ uuid: 'scope-own', owner: VIEWER });
    await seedPlaylist({ uuid: 'scope-private', owner: SAM, isPublic: false });
    await seedPlaylist({ uuid: 'scope-empty', owner: SAM, climbs: 0 });
    await seedPlaylist({ uuid: 'scope-generated', owner: SAM, generated: 'kilter:1:10:40:fresh' });
    await seedPlaylist({ uuid: 'scope-pat', owner: PRIVATE_PAT });
  }

  it('counts the layout, the board type, every board, and the other layouts', async () => {
    await seedScope();
    const reply = await run<ScopeReply>(SCOPE_COUNTS, { input: { boardType: 'kilter', layoutId: 1 } }, VIEWER);
    expect(reply.playlistScopeCounts).toEqual({
      boardType: 'kilter',
      layoutId: 1,
      layoutCount: 3,
      boardTypeCount: 5,
      allBoardsCount: 6,
      otherLayouts: [{ layoutId: 8, layoutName: 'Kilter Board Homewall', count: 1 }],
    });
  });

  it('counts the viewer’s own playlists for everyone else', async () => {
    await seedScope();
    const signedOut = await run<ScopeReply>(SCOPE_COUNTS, { input: { boardType: 'kilter', layoutId: 1 } }, null);
    expect(signedOut.playlistScopeCounts.layoutCount).toBe(4);
  });

  it('lists every layout when no layout is given', async () => {
    await seedScope();
    const reply = await run<ScopeReply>(SCOPE_COUNTS, { input: { boardType: 'kilter' } }, VIEWER);
    expect(reply.playlistScopeCounts.layoutCount).toBe(0);
    expect(reply.playlistScopeCounts.otherLayouts.map((layout) => [layout.layoutId, layout.count])).toEqual([
      [1, 3],
      [8, 1],
    ]);
  });

  it('agrees with the Discover list each width opens', async () => {
    await seedScope();
    // A co-owned list counts once, as Discover shows it once.
    const shared = await seedPlaylist({ uuid: 'scope-co-owned', owner: SAM });
    await db.insert(dbSchema.playlistOwnership).values({ playlistId: shared, userId: ALEX, role: 'owner' });

    const counts = (await run<ScopeReply>(SCOPE_COUNTS, { input: { boardType: 'kilter', layoutId: 1 } }, VIEWER))
      .playlistScopeCounts;
    const discoverTotal = async (scope: { boardType?: string; layoutId?: number }) =>
      (
        await run<{ discoverPlaylists: { totalCount: number } }>(
          /* GraphQL */ `
            query Discover($input: DiscoverPlaylistsInput!) {
              discoverPlaylists(input: $input) {
                totalCount
              }
            }
          `,
          { input: { ...scope, generatedRecommendation: false, excludeCreatorIds: [VIEWER] } },
          VIEWER,
        )
      ).discoverPlaylists.totalCount;

    expect(counts.layoutCount).toBe(await discoverTotal({ boardType: 'kilter', layoutId: 1 }));
    expect(counts.boardTypeCount).toBe(await discoverTotal({ boardType: 'kilter' }));
    expect(counts.allBoardsCount).toBe(await discoverTotal({}));
    for (const other of counts.otherLayouts) {
      expect(other.count).toBe(await discoverTotal({ boardType: 'kilter', layoutId: other.layoutId }));
    }
  });

  it('names the other layouts of every catalogue board, MoonBoard included', async () => {
    await seedPlaylist({ uuid: 'scope-moon-2016', owner: SAM, boardType: 'moonboard', layoutId: 2 });
    await seedPlaylist({ uuid: 'scope-moon-2024', owner: ALEX, boardType: 'moonboard', layoutId: 3 });
    await seedPlaylist({
      uuid: 'scope-moon-circuit',
      owner: ALEX,
      boardType: 'moonboard',
      layoutId: null,
      summaryLayoutId: 4,
    });
    await seedPlaylist({ uuid: 'scope-woods', owner: SAM, boardType: 'woods', layoutId: 1 });
    await seedPlaylist({ uuid: 'scope-tension', owner: SAM, boardType: 'tension', layoutId: 10 });

    const moonboard = await run<ScopeReply>(SCOPE_COUNTS, { input: { boardType: 'moonboard', layoutId: 2 } }, VIEWER);
    expect(moonboard.playlistScopeCounts.otherLayouts).toEqual([
      { layoutId: 3, layoutName: 'MoonBoard 2024', count: 1 },
      { layoutId: 4, layoutName: 'MoonBoard Masters 2017', count: 1 },
    ]);
    // Woods is code-defined like MoonBoard; Tension comes from the generated Aurora table.
    for (const [boardType, layoutId, layoutName] of [
      ['woods', 1, 'Original'],
      ['tension', 10, 'Tension Board 2 Mirror'],
    ] as const) {
      const reply = await run<ScopeReply>(SCOPE_COUNTS, { input: { boardType } }, VIEWER);
      expect(reply.playlistScopeCounts.otherLayouts).toEqual([{ layoutId, layoutName, count: 1 }]);
    }
  });

  it('never lists spray walls, which would name private ones', async () => {
    await seedPlaylist({ uuid: 'scope-spray-mine', owner: SAM, boardType: 'spray', layoutId: 900001 });
    await seedPlaylist({ uuid: 'scope-spray-other', owner: ALEX, boardType: 'spray', layoutId: 900002 });
    const reply = await run<ScopeReply>(SCOPE_COUNTS, { input: { boardType: 'spray', layoutId: 900001 } }, VIEWER);
    expect(reply.playlistScopeCounts).toMatchObject({ layoutCount: 1, boardTypeCount: 2, otherLayouts: [] });
  });
});

const SEARCH = /* GraphQL */ `
  query Search($input: SearchPlaylistsInput!) {
    searchPlaylists(input: $input) {
      totalCount
      hasMore
      playlists {
        uuid
        boardType
        layoutId
        primaryLayoutId
        layoutName
      }
      creators {
        userId
        displayName
        avatarUrl
        playlistCount
      }
    }
  }
`;

type SearchReply = {
  searchPlaylists: {
    totalCount: number;
    hasMore: boolean;
    playlists: Array<{
      uuid: string;
      boardType: string;
      layoutId: number | null;
      primaryLayoutId: number | null;
      layoutName: string | null;
    }>;
    creators: Array<{ userId: string; displayName: string; avatarUrl: string | null; playlistCount: number }>;
  };
};

describe('searchPlaylists across boards', () => {
  async function seedSearch() {
    // Bigger lists rank first within a band, so the preference has to beat size.
    await seedPlaylist({ uuid: 'search-tension', owner: ALEX, name: 'Crimp ladder', boardType: 'tension', climbs: 9 });
    await seedPlaylist({ uuid: 'search-homewall', owner: SAM, name: 'Crimp homewall', layoutId: 8, climbs: 6 });
    await seedPlaylist({
      uuid: 'search-circuit',
      owner: SAM,
      name: 'Crimp circuit',
      layoutId: null,
      summaryLayoutId: 1,
      climbs: 3,
    });
    await seedPlaylist({ uuid: 'search-original', owner: ALEX, name: 'Morning crimps', climbs: 2 });
    await seedPlaylist({ uuid: 'search-pat', owner: PRIVATE_PAT, name: 'Crimp secrets' });
    await seedPlaylist({ uuid: 'search-other-name', owner: SAM, name: 'Slopers', boardType: 'moonboard', layoutId: 2 });
  }

  it('ranks your layout, then your board type, then the rest, and labels each row', async () => {
    await seedSearch();
    const reply = await run<SearchReply>(
      SEARCH,
      { input: { query: 'crimp', preferBoardType: 'kilter', preferLayoutId: 1 } },
      VIEWER,
    );
    expect(reply.searchPlaylists.playlists).toEqual([
      // On Original: the circuit by its majority layout, then the smaller list.
      {
        uuid: 'search-circuit',
        boardType: 'kilter',
        layoutId: null,
        primaryLayoutId: 1,
        layoutName: 'Kilter Board Original',
      },
      {
        uuid: 'search-original',
        boardType: 'kilter',
        layoutId: 1,
        primaryLayoutId: 1,
        layoutName: 'Kilter Board Original',
      },
      {
        uuid: 'search-homewall',
        boardType: 'kilter',
        layoutId: 8,
        primaryLayoutId: 8,
        layoutName: 'Kilter Board Homewall',
      },
      expect.objectContaining({ uuid: 'search-tension', boardType: 'tension' }),
    ]);
    // A private account's playlist never shows to a stranger.
    expect(reply.searchPlaylists.totalCount).toBe(4);
  });

  it('names a MoonBoard row by its catalogue layout and never names a spray wall', async () => {
    await seedSearch();
    await seedPlaylist({
      uuid: 'search-spray',
      owner: ALEX,
      name: 'Sloper spray',
      boardType: 'spray',
      layoutId: 900001,
    });
    const reply = await run<SearchReply>(SEARCH, { input: { query: 'sloper' } }, null);
    expect(
      Object.fromEntries(reply.searchPlaylists.playlists.map((playlist) => [playlist.uuid, playlist.layoutName])),
    ).toEqual({ 'search-other-name': 'MoonBoard 2016', 'search-spray': null });
  });

  it('returns the grade band Discover returns', async () => {
    await seedSearch();
    const [original] = await db
      .select({ id: dbSchema.playlists.id })
      .from(dbSchema.playlists)
      .where(sql`${dbSchema.playlists.uuid} = 'search-original'`);
    await db.insert(dbSchema.playlistGradeSummaries).values({
      playlistId: original.id,
      boardType: 'kilter',
      gradedClimbCount: 2,
      minDifficulty: 14,
      p10Difficulty: 14,
      medianDifficulty: 16,
      p90Difficulty: 18,
      maxDifficulty: 18,
    });
    const GRADE_BAND = /* GraphQL */ `
      fragment Band on DiscoverablePlaylist {
        uuid
        gradeSummary {
          gradedClimbCount
          minDifficulty
          p10Difficulty
          medianDifficulty
          p90Difficulty
          maxDifficulty
        }
      }
      query Bands($search: SearchPlaylistsInput!, $discover: DiscoverPlaylistsInput!) {
        searchPlaylists(input: $search) {
          playlists {
            ...Band
          }
        }
        discoverPlaylists(input: $discover) {
          playlists {
            ...Band
          }
        }
      }
    `;
    type Band = { uuid: string; gradeSummary: Record<string, number> | null };
    const reply = await run<{
      searchPlaylists: { playlists: Band[] };
      discoverPlaylists: { playlists: Band[] };
    }>(GRADE_BAND, { search: { query: 'crimp' }, discover: { boardType: 'kilter' } }, null);

    const searched = new Map(reply.searchPlaylists.playlists.map((row) => [row.uuid, row.gradeSummary]));
    const discovered = new Map(reply.discoverPlaylists.playlists.map((row) => [row.uuid, row.gradeSummary]));
    expect(searched.get('search-original')).toEqual({
      gradedClimbCount: 2,
      minDifficulty: 14,
      p10Difficulty: 14,
      medianDifficulty: 16,
      p90Difficulty: 18,
      maxDifficulty: 18,
    });
    expect(searched.get('search-original')).toEqual(discovered.get('search-original'));
    // No graded climb, no band.
    expect(searched.get('search-homewall')).toBeNull();
  });

  it('filters by layout with Discover’s layout rule', async () => {
    await seedSearch();
    const reply = await run<SearchReply>(SEARCH, { input: { query: 'crimp', boardType: 'kilter', layoutId: 1 } }, null);
    expect(reply.searchPlaylists.playlists.map((playlist) => playlist.uuid)).toEqual([
      'search-circuit',
      'search-original',
    ]);
  });

  it('pages', async () => {
    await seedSearch();
    const first = await run<SearchReply>(SEARCH, { input: { query: 'crimp', limit: 3 } }, null);
    expect(first.searchPlaylists).toMatchObject({ totalCount: 4, hasMore: true });
    const second = await run<SearchReply>(SEARCH, { input: { query: 'crimp', limit: 3, offset: 3 } }, null);
    expect(second.searchPlaylists.playlists).toHaveLength(1);
    expect(second.searchPlaylists.hasMore).toBe(false);
    expect(second.searchPlaylists.creators).toEqual([]);
  });

  it('finds climbers by the name their profile shows, never a hidden private account', async () => {
    await seedSearch();
    const reply = await run<SearchReply>(SEARCH, { input: { query: 'sam' } }, VIEWER);
    expect(reply.searchPlaylists.playlists).toEqual([]);
    expect(reply.searchPlaylists.creators).toEqual([
      { userId: SAM, displayName: 'Sam Crimps', avatarUrl: 'https://example.test/sam.png', playlistCount: 3 },
    ]);
  });
});

const CREATORS = /* GraphQL */ `
  query Creators($input: GetPlaylistCreatorsInput!) {
    playlistCreators(input: $input) {
      userId
      displayName
      playlistCount
    }
  }
`;

type CreatorsReply = { playlistCreators: Array<{ userId: string; displayName: string; playlistCount: number }> };

describe('playlistCreators without a board', () => {
  it('lists creators from every board, and from one board type without a layout', async () => {
    await seedPlaylist({ uuid: 'creators-sam-kilter', owner: SAM });
    await seedPlaylist({ uuid: 'creators-sam-moon', owner: SAM, boardType: 'moonboard', layoutId: 2 });
    await seedPlaylist({ uuid: 'creators-alex-moon', owner: ALEX, boardType: 'moonboard', layoutId: 2 });

    const everywhere = await run<CreatorsReply>(CREATORS, { input: {} }, null);
    expect(everywhere.playlistCreators).toEqual([
      { userId: SAM, displayName: 'Sam Crimps', playlistCount: 2 },
      { userId: ALEX, displayName: `${ALEX} account`, playlistCount: 1 },
    ]);

    const moonboard = await run<CreatorsReply>(CREATORS, { input: { boardType: 'moonboard' } }, null);
    expect(moonboard.playlistCreators.map((creator) => [creator.userId, creator.playlistCount])).toEqual([
      [SAM, 1],
      [ALEX, 1],
    ]);
  });
});
