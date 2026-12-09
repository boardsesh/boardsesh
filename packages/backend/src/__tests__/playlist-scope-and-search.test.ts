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
  if (reply.errors?.length) {
    throw new Error(reply.errors.map((error) => error.message).join('; '));
  }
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
  // Pins are named too: the save-count tests reuse playlist id 1 after RESTART
  // IDENTITY, and CI's backend run kept the previous test's pins without it.
  await db.execute(sql`TRUNCATE playlists, playlist_follows, user_playlist_pins RESTART IDENTITY CASCADE`);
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
    await seedPlaylist({ uuid: 'search-original', owner: ALEX, name: 'Crimps for the morning', climbs: 2 });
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

describe('searchPlaylists ranking and Boardsesh mixes', () => {
  const RANKED = /* GraphQL */ `
    query Ranked($input: SearchPlaylistsInput!) {
      searchPlaylists(input: $input) {
        totalCount
        hasMore
        playlists {
          uuid
          saveCount
          isGeneratedRecommendation
          generatedKind
          generatedAngle
        }
      }
    }
  `;
  type RankedRow = {
    uuid: string;
    saveCount: number;
    isGeneratedRecommendation: boolean;
    generatedKind: string | null;
    generatedAngle: number | null;
  };
  type RankedReply = { searchPlaylists: { totalCount: number; hasMore: boolean; playlists: RankedRow[] } };

  async function search(input: Record<string, unknown>, userId: string | null = VIEWER) {
    return (await run<RankedReply>(RANKED, { input }, userId)).searchPlaylists;
  }

  async function save(playlistId: bigint, userIds: string[]) {
    await db.insert(dbSchema.userPlaylistPins).values(userIds.map((userId) => ({ userId, playlistId })));
  }

  it('puts the whole name first, then its start, then a word start, then anywhere', async () => {
    // The weakest match is the biggest, most saved list on the preferred layout:
    // match quality still wins.
    const contains = await seedPlaylist({ uuid: 'rank-contains', owner: SAM, name: 'Microcrimps', climbs: 9 });
    await save(contains, [VIEWER, ALEX]);
    await seedPlaylist({ uuid: 'rank-word', owner: ALEX, name: 'Morning crimps', boardType: 'tension', climbs: 4 });
    await seedPlaylist({ uuid: 'rank-punctuation', owner: ALEX, name: 'TB2/Crimps', boardType: 'tension', climbs: 3 });
    await seedPlaylist({ uuid: 'rank-prefix', owner: ALEX, name: 'Crimpy warmups', boardType: 'tension' });
    await seedPlaylist({ uuid: 'rank-exact', owner: ALEX, name: 'CRIMP', boardType: 'moonboard', layoutId: 2 });

    const result = await search({ query: 'crimp', preferBoardType: 'kilter', preferLayoutId: 1 });
    expect(result.playlists.map((row) => row.uuid)).toEqual([
      'rank-exact',
      'rank-prefix',
      // Two word starts: the bigger one first.
      'rank-word',
      'rank-punctuation',
      'rank-contains',
    ]);
    expect(result.totalCount).toBe(5);
  });

  it('puts a climber’s list before a Boardsesh mix that matches as well', async () => {
    // The mix is on the preferred layout and bigger; the climber's list is on another board.
    await seedPlaylist({
      uuid: 'rank-mix',
      owner: ALEX,
      name: 'Moon Crowd Favorites',
      climbs: 6,
      generated: 'kilter:1:10:40:crowd-favorites',
    });
    await seedPlaylist({
      uuid: 'rank-climber',
      owner: SAM,
      name: 'Moon starters',
      boardType: 'moonboard',
      layoutId: 2,
    });

    const result = await search({ query: 'moon', preferBoardType: 'kilter', preferLayoutId: 1 });
    expect(result.playlists.map((row) => row.uuid)).toEqual(['rank-climber', 'rank-mix']);
  });

  it('ranks your layout, then your board, then the rest, and only then saves', async () => {
    const elsewhere = await seedPlaylist({ uuid: 'rank-tension', owner: SAM, name: 'Slab day', boardType: 'tension' });
    await save(elsewhere, [VIEWER, ALEX, PRIVATE_PAT]);
    await seedPlaylist({ uuid: 'rank-homewall', owner: SAM, name: 'Slab hour', layoutId: 8 });
    await seedPlaylist({ uuid: 'rank-original', owner: SAM, name: 'Slab fest' });

    const result = await search({ query: 'slab', preferBoardType: 'kilter', preferLayoutId: 1 });
    expect(result.playlists.map((row) => row.uuid)).toEqual(['rank-original', 'rank-homewall', 'rank-tension']);
  });

  it('orders equal matches by the save count the row shows, then by size', async () => {
    const big = await seedPlaylist({ uuid: 'rank-big', owner: SAM, name: 'Pinch session', climbs: 8 });
    // The owner pinning their own list is not a save; an older app's follow is.
    await save(big, [SAM]);
    await db.insert(dbSchema.playlistFollows).values({ followerId: ALEX, playlistUuid: 'rank-big' });
    const saved = await seedPlaylist({ uuid: 'rank-saved', owner: ALEX, name: 'Pinch party', climbs: 2 });
    // A pin and a follow by one climber count once.
    await save(saved, [VIEWER, PRIVATE_PAT]);
    await db.insert(dbSchema.playlistFollows).values({ followerId: VIEWER, playlistUuid: 'rank-saved' });
    await seedPlaylist({ uuid: 'rank-small', owner: ALEX, name: 'Pinch power', climbs: 1 });

    const result = await search({ query: 'pinch' });
    expect(result.playlists.map(({ uuid, saveCount }) => ({ uuid, saveCount }))).toEqual([
      { uuid: 'rank-saved', saveCount: 2 },
      { uuid: 'rank-big', saveCount: 1 },
      { uuid: 'rank-small', saveCount: 0 },
    ]);
  });

  it('reads punctuation in the query literally', async () => {
    await seedPlaylist({ uuid: 'rank-plus', owner: SAM, name: 'Benchmarks (V4+) set' });
    await seedPlaylist({ uuid: 'rank-dot', owner: SAM, name: 'V4.x circuit' });

    expect((await search({ query: '(v4+' })).playlists.map((row) => row.uuid)).toEqual(['rank-plus']);
    expect((await search({ query: 'v4.' })).playlists.map((row) => row.uuid)).toEqual(['rank-dot']);
    expect((await search({ query: '[a-z]*' })).playlists).toEqual([]);
  });

  it('reads LIKE wildcards and a backslash in the query literally', async () => {
    await seedPlaylist({ uuid: 'rank-percent', owner: SAM, name: '100% sends' });
    await seedPlaylist({ uuid: 'rank-percent-lead', owner: SAM, name: '% club' });
    await seedPlaylist({ uuid: 'rank-underscore', owner: SAM, name: 'tb2_spray' });
    await seedPlaylist({ uuid: 'rank-backslash', owner: SAM, name: 'left\\right' });
    await seedPlaylist({ uuid: 'rank-plain', owner: SAM, name: 'Plain project list' });

    // "%" alone must not match every name; the name that starts with it ranks first.
    const percent = await search({ query: '%' });
    expect(percent.playlists.map((row) => row.uuid)).toEqual(['rank-percent-lead', 'rank-percent']);
    expect(percent.totalCount).toBe(2);
    expect((await search({ query: '_' })).playlists.map((row) => row.uuid)).toEqual(['rank-underscore']);
    expect((await search({ query: '\\' })).playlists.map((row) => row.uuid)).toEqual(['rank-backslash']);
  });

  async function seedMixes() {
    await seedPlaylist({
      uuid: 'mix-favorites',
      owner: ALEX,
      name: 'Kilter Crowd Favorites',
      generated: 'kilter:1:10:40:crowd-favorites',
    });
    await seedPlaylist({
      uuid: 'mix-gems',
      owner: ALEX,
      name: 'Kilter Hidden Gems',
      layoutId: 8,
      generated: 'kilter:8:25:45:hidden-gems',
    });
    await seedPlaylist({ uuid: 'mix-climber', owner: SAM, name: 'Kilter projects' });
  }

  it('keeps only Boardsesh mixes, or only climbers’ lists, and counts the same rows', async () => {
    await seedMixes();

    const mixes = await search({ query: 'kilter', generatedRecommendation: true, limit: 1 });
    expect(mixes).toMatchObject({ totalCount: 2, hasMore: true });
    expect(mixes.playlists.every((row) => row.isGeneratedRecommendation)).toBe(true);

    const climbers = await search({ query: 'kilter', generatedRecommendation: false });
    expect(climbers).toMatchObject({ totalCount: 1, hasMore: false });
    expect(climbers.playlists.map((row) => row.uuid)).toEqual(['mix-climber']);
  });

  it('returns both kinds when the filter is left out or null, as older apps send it', async () => {
    await seedMixes();
    for (const input of [{ query: 'kilter' }, { query: 'kilter', generatedRecommendation: null }]) {
      const result = await search(input, null);
      expect(result.totalCount).toBe(3);
      // The climber's list first, then the mixes.
      expect(result.playlists[0].uuid).toBe('mix-climber');
      expect(new Set(result.playlists.map((row) => row.uuid))).toEqual(
        new Set(['mix-climber', 'mix-favorites', 'mix-gems']),
      );
    }
  });

  it('names the kind and angle of a mix from its key, on search and Discover alike', async () => {
    await seedMixes();
    const expected = {
      'mix-favorites': { generatedKind: 'crowd-favorites', generatedAngle: 40 },
      'mix-gems': { generatedKind: 'hidden-gems', generatedAngle: 45 },
      'mix-climber': { generatedKind: null, generatedAngle: null },
    };
    const searched = await search({ query: 'kilter' });
    expect(
      Object.fromEntries(
        searched.playlists.map(({ uuid, generatedKind, generatedAngle }) => [uuid, { generatedKind, generatedAngle }]),
      ),
    ).toEqual(expected);

    const discovered = await run<{ discoverPlaylists: { playlists: RankedRow[] } }>(
      /* GraphQL */ `
        query Discover($input: DiscoverPlaylistsInput!) {
          discoverPlaylists(input: $input) {
            playlists {
              uuid
              generatedKind
              generatedAngle
            }
          }
        }
      `,
      { input: { boardType: 'kilter' } },
      null,
    );
    expect(
      Object.fromEntries(
        discovered.discoverPlaylists.playlists.map(({ uuid, generatedKind, generatedAngle }) => [
          uuid,
          { generatedKind, generatedAngle },
        ]),
      ),
    ).toEqual(expected);
  });
});

const DISCOVER_KIND = /* GraphQL */ `
  query DiscoverKind($input: DiscoverPlaylistsInput!) {
    discoverPlaylists(input: $input) {
      totalCount
      playlists {
        uuid
        generatedKind
      }
    }
  }
`;

type DiscoverKindReply = {
  discoverPlaylists: { totalCount: number; playlists: Array<{ uuid: string; generatedKind: string | null }> };
};

describe('discoverPlaylists generatedKind', () => {
  async function discover(input: Record<string, unknown>) {
    return (await run<DiscoverKindReply>(DISCOVER_KIND, { input }, null)).discoverPlaylists;
  }

  async function seedKinds() {
    await seedPlaylist({ uuid: 'kind-favorites', owner: ALEX, generated: 'kilter:1:10:40:crowd-favorites' });
    // Renamed, or a future translated name: the filter reads the key, never the name.
    await seedPlaylist({
      uuid: 'kind-favorites-renamed',
      owner: ALEX,
      name: 'Lieblinge der Crew',
      generated: 'kilter:1:7:40:crowd-favorites',
    });
    await seedPlaylist({ uuid: 'kind-gems', owner: ALEX, generated: 'kilter:1:10:40:hidden-gems' });
    await seedPlaylist({
      uuid: 'kind-fresh-tension',
      owner: ALEX,
      boardType: 'tension',
      layoutId: 9,
      generated: 'tension:9:1:40:fresh',
    });
    // A climber's list named like a mix is still a climber's list.
    await seedPlaylist({ uuid: 'kind-climber', owner: SAM, name: 'Crowd Favorites · my picks' });
    // A key in another shape has no kind.
    await seedPlaylist({ uuid: 'kind-malformed', owner: ALEX, generated: 'kilter:1:10:crowd-favorites' });
  }

  it('keeps one kind of mix, by its key, and counts the same rows', async () => {
    await seedKinds();

    const favorites = await discover({ generatedKind: 'crowd-favorites', generatedRecommendation: true });
    expect(favorites.totalCount).toBe(2);
    expect(new Set(favorites.playlists.map((row) => row.uuid))).toEqual(
      new Set(['kind-favorites', 'kind-favorites-renamed']),
    );

    // Without generatedRecommendation, the kind alone still means mixes only.
    const gems = await discover({ generatedKind: 'hidden-gems' });
    expect(gems).toEqual({ totalCount: 1, playlists: [{ uuid: 'kind-gems', generatedKind: 'hidden-gems' }] });
  });

  it('narrows with the board, layout and name filters', async () => {
    await seedKinds();

    expect((await discover({ generatedKind: 'fresh', boardType: 'kilter' })).totalCount).toBe(0);
    expect((await discover({ generatedKind: 'fresh', boardType: 'tension', layoutId: 9 })).playlists).toEqual([
      { uuid: 'kind-fresh-tension', generatedKind: 'fresh' },
    ]);
    const named = await discover({ generatedKind: 'crowd-favorites', boardType: 'kilter', layoutId: 1, name: 'crew' });
    expect(named.playlists.map((row) => row.uuid)).toEqual(['kind-favorites-renamed']);
  });

  it('leaves every list in when the kind is null or left out, as older apps send it', async () => {
    await seedKinds();
    expect((await discover({})).totalCount).toBe(6);
    expect((await discover({ generatedKind: null })).totalCount).toBe(6);
  });

  it('rejects an unknown kind, a LIKE pattern and a kind of climber list', async () => {
    await seedKinds();
    for (const input of [
      { generatedKind: 'Crowd Favorites' },
      { generatedKind: '%' },
      { generatedKind: '' },
      { generatedKind: 'crowd-favorites', generatedRecommendation: false },
    ]) {
      await expect(discover(input)).rejects.toThrow(/crowd-favorites|generatedKind needs/);
    }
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
