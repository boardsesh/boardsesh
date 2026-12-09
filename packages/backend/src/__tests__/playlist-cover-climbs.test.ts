import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import { inArray, like, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { logger } from '../utils/logger';
import { schema as executableSchema } from '../graphql/index';
import { playlistFieldResolvers } from '../graphql/resolvers/playlists/queries';
import { clampCoverClimbLimit, COVER_CLIMBS_WALK_CAP } from '../graphql/resolvers/playlists/helpers/cover-climbs';

// ---------------------------------------------------------------------------
// `coverClimbs` on Playlist and DiscoverablePlaylist, against a real database
// through the whole schema, so the batched field resolver runs the way the app
// reads it: the first climbs by position that the viewer may see.
// ---------------------------------------------------------------------------

const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

const PREFIX = 'cover-climbs-';
const OWNER = `${PREFIX}owner`;
const OTHER = `${PREFIX}other`;
const USERS = [OWNER, OTHER];
// The owner's private spray wall.
const WALL_BOARD = `${PREFIX}wall`;
const WALL_LAYOUT = 987_321;
// A Quantum layout no released model uses.
const UNRELEASED_QUANTUM_LAYOUT = 9105;
const RELEASED_QUANTUM_LAYOUT = 9101;

function viewer(userId: string | null): ConnectionContext {
  return {
    connectionId: `conn-${userId ?? 'anon'}`,
    isAuthenticated: userId !== null,
    userId: userId ?? undefined,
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

type SeedClimb = {
  uuid: string;
  boardType?: string;
  layoutId?: number;
  frames?: string | null;
  isDraft?: boolean;
  isListed?: boolean;
  isHidden?: boolean;
  userId?: string | null;
  angle?: number | null;
  compatibleSizeIds?: number[] | null;
};

async function seedClimb({
  uuid,
  boardType = 'kilter',
  layoutId = 1,
  frames = `p1r12-${uuid}`,
  isDraft = false,
  // A Boardsesh draft is stored unlisted (`isListed: !isDraft` on save).
  isListed = !isDraft,
  isHidden = false,
  userId = null,
  angle = 40,
  compatibleSizeIds = [10, 11],
}: SeedClimb) {
  await db.insert(dbSchema.boardClimbs).values({
    uuid: `${PREFIX}${uuid}`,
    boardType,
    layoutId,
    frames,
    isDraft,
    userId,
    angle,
    compatibleSizeIds,
    isListed,
    isHidden,
    name: uuid,
    setterUsername: 'setter',
  });
}

type SeedPlaylist = {
  name: string;
  boardType?: string;
  layoutId?: number | null;
  isPublic?: boolean;
  /** Climb uuids (without the prefix) and the position and angle each row stores. */
  rows?: Array<{ climb: string; position: number; angle?: number | null; addedAt?: Date }>;
};

const seeded = new Map<string, bigint>();

async function seedPlaylist({ name, boardType = 'kilter', layoutId = 1, isPublic = true, rows = [] }: SeedPlaylist) {
  const uuid = `${PREFIX}${name}`;
  const [playlist] = await db
    .insert(dbSchema.playlists)
    .values({ uuid, boardType, layoutId, name: `Cover ${name}`, isPublic })
    .returning({ id: dbSchema.playlists.id });
  await db.insert(dbSchema.playlistOwnership).values({ playlistId: playlist.id, userId: OWNER, role: 'owner' });
  for (const row of rows) {
    await db.insert(dbSchema.playlistClimbs).values({
      playlistId: playlist.id,
      climbUuid: `${PREFIX}${row.climb}`,
      position: row.position,
      angle: row.angle === undefined ? 40 : row.angle,
      ...(row.addedAt ? { addedAt: row.addedAt } : {}),
    });
  }
  seeded.set(name, playlist.id);
  return playlist.id;
}

const id = (name: string): string => {
  const playlistId = seeded.get(name);
  if (playlistId === undefined) {
    throw new Error(`no seeded playlist ${name}`);
  }
  return playlistId.toString();
};

const uuids = (covers: Array<{ uuid: string }>) => covers.map((cover) => cover.uuid.slice(PREFIX.length));

/** The cover lateral is the only select that names both a playlist id and compatible sizes. */
function coverSelects(spy: { mock: { calls: unknown[][] } }): number {
  return spy.mock.calls.filter(([fields]) => {
    if (fields == null || typeof fields !== 'object') {
      return false;
    }
    return 'playlistId' in fields && 'compatibleSizeIds' in fields && 'frames' in fields;
  }).length;
}

async function cleanUp() {
  await db.delete(dbSchema.playlists).where(like(dbSchema.playlists.uuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbs).where(like(dbSchema.boardClimbs.uuid, `${PREFIX}%`));
  await db.execute(sql`DELETE FROM spray_walls WHERE board_uuid = ${WALL_BOARD}`);
  await db.execute(sql`DELETE FROM user_boards WHERE uuid = ${WALL_BOARD}`);
  await db.delete(dbSchema.userProfiles).where(inArray(dbSchema.userProfiles.userId, USERS));
}

beforeAll(async () => {
  await cleanUp();
  for (const userId of USERS) {
    await db
      .insert(dbSchema.users)
      .values({ id: userId, email: `${userId}@test.invalid`, name: userId })
      .onConflictDoNothing();
  }

  // Kilter: four published climbs, the owner's draft, one with no frames and one
  // with NULL frames, and a Tension climb a legacy row put in a Kilter list.
  for (const climb of ['a', 'b', 'c', 'd']) {
    await seedClimb({ uuid: climb });
  }
  await seedClimb({ uuid: 'draft', isDraft: true, userId: OWNER });
  // Published but unlisted, the owner's own; and published, listed, hidden by moderation.
  await seedClimb({ uuid: 'unlisted', isListed: false, userId: OWNER });
  await seedClimb({ uuid: 'hidden', isHidden: true });
  await seedClimb({ uuid: 'blank', frames: '' });
  await seedClimb({ uuid: 'no-frames', frames: null });
  await seedClimb({ uuid: 'tension', boardType: 'tension', layoutId: 9 });
  // Added without an angle (a synced circuit): the setter's angle stands in.
  await seedClimb({ uuid: 'setter-angle', angle: 25, compatibleSizeIds: null });

  // The owner's PRIVATE spray wall and a climb on it.
  await db.execute(sql`
    INSERT INTO user_boards (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, is_public)
    VALUES (${WALL_BOARD}, ${WALL_BOARD}, ${OWNER}, 'spray', ${WALL_LAYOUT}, ${WALL_LAYOUT}, '1', 'Garage', false)
  `);
  await db.execute(sql`INSERT INTO spray_walls (board_uuid, layout_id) VALUES (${WALL_BOARD}, ${WALL_LAYOUT})`);
  await seedClimb({ uuid: 'spray', boardType: 'spray', layoutId: WALL_LAYOUT, compatibleSizeIds: null });

  // Quantum: one climb on a released model, one on a model that is not out.
  await seedClimb({ uuid: 'quantum-out', boardType: 'quantum', layoutId: RELEASED_QUANTUM_LAYOUT });
  await seedClimb({ uuid: 'quantum-unreleased', boardType: 'quantum', layoutId: UNRELEASED_QUANTUM_LAYOUT });

  // Rows inserted out of position order, so the row id order is not the answer;
  // two rows share position 2 and come back in the list's order, earlier add first.
  // Only while the limit keeps both: a limit that cuts through the tie picks in
  // index order (`playlistCoverClimbsQuery`), and this test schema has no
  // `playlist_climbs_position_idx`, so its plan is not production's. Read this
  // list with limit 1 or 3; the limit-2 cases use `hidden-first`.
  await seedPlaylist({
    name: 'ordered',
    rows: [
      { climb: 'd', position: 5 },
      { climb: 'c', position: 2, addedAt: new Date('2026-11-02T00:00:00Z') },
      { climb: 'a', position: 0 },
      { climb: 'b', position: 2, addedAt: new Date('2026-11-01T00:00:00Z') },
    ],
  });
  // Every hidden or undrawable row first, then the drawable ones.
  await seedPlaylist({
    name: 'hidden-first',
    rows: [
      { climb: 'draft', position: 0 },
      { climb: 'blank', position: 1 },
      { climb: 'no-frames', position: 2 },
      { climb: 'tension', position: 3 },
      { climb: 'a', position: 4 },
      { climb: 'b', position: 5 },
      { climb: 'c', position: 6 },
      { climb: 'd', position: 7 },
    ],
  });
  await seedPlaylist({ name: 'empty' });
  await seedPlaylist({ name: 'only-hidden', rows: [{ climb: 'draft', position: 0 }] });
  // A run of hidden climbs as long as the walk cap, then a drawable one: just past
  // the cap, and as the cap's last row.
  const skipped = Array.from({ length: COVER_CLIMBS_WALK_CAP }, (_, index) => `skipped-${index}`);
  for (const climb of skipped) {
    await seedClimb({ uuid: climb, isHidden: true });
  }
  await seedPlaylist({
    name: 'past-cap',
    rows: [...skipped.map((climb, position) => ({ climb, position })), { climb: 'a', position: skipped.length }],
  });
  await seedPlaylist({
    name: 'at-cap',
    rows: [
      ...skipped.slice(1).map((climb, position) => ({ climb, position })),
      { climb: 'a', position: skipped.length - 1 },
    ],
  });
  await seedPlaylist({
    name: 'browse',
    rows: [
      { climb: 'unlisted', position: 0 },
      { climb: 'hidden', position: 1 },
      { climb: 'a', position: 2 },
    ],
  });
  await seedPlaylist({ name: 'circuit', layoutId: null, rows: [{ climb: 'setter-angle', position: 0, angle: null }] });
  await seedPlaylist({
    name: 'spray',
    boardType: 'spray',
    layoutId: WALL_LAYOUT,
    rows: [{ climb: 'spray', position: 0 }],
  });
  await seedPlaylist({
    name: 'quantum',
    boardType: 'quantum',
    layoutId: null,
    rows: [
      { climb: 'quantum-unreleased', position: 0 },
      { climb: 'quantum-out', position: 1 },
    ],
  });
});

afterAll(cleanUp);

afterEach(() => {
  vi.restoreAllMocks();
});

const PLAYLIST_COVER = /* GraphQL */ `
  query PlaylistCover($id: ID!, $limit: Int) {
    playlist(playlistId: $id) {
      coverClimbs(limit: $limit) {
        uuid
        frames
        layoutId
        compatibleSizeIds
        angle
      }
    }
  }
`;

type CoverClimbReply = {
  uuid: string;
  frames: string;
  layoutId: number;
  compatibleSizeIds: number[] | null;
  angle: number | null;
};

async function playlistCover(name: string, limit: number | null, userId: string | null) {
  const reply = await run<{ playlist: { coverClimbs: CoverClimbReply[] } | null }>(
    PLAYLIST_COVER,
    { id: `${PREFIX}${name}`, limit },
    userId,
  );
  if (!reply.playlist) {
    throw new Error(`playlist ${name} not visible`);
  }
  return reply.playlist.coverClimbs;
}

describe('coverClimbs', () => {
  it('returns the first climbs by position, then by when they were added, with what a render needs', async () => {
    const covers = await playlistCover('ordered', 3, OTHER);
    expect(uuids(covers)).toEqual(['a', 'b', 'c']);
    expect(covers[0]).toEqual({
      uuid: `${PREFIX}a`,
      frames: 'p1r12-a',
      layoutId: 1,
      compatibleSizeIds: [10, 11],
      angle: 40,
    });
  });

  it('uses the setter’s angle when the row stores none, and passes missing size data through as null', async () => {
    expect(await playlistCover('circuit', 1, OTHER)).toEqual([
      { uuid: `${PREFIX}setter-angle`, frames: 'p1r12-setter-angle', layoutId: 1, compatibleSizeIds: null, angle: 25 },
    ]);
  });

  it('skips drafts, their owner’s included, and climbs it cannot draw', async () => {
    // A draft, blank and NULL frames, and a Tension row in a Kilter list: none leads a cover.
    expect(uuids(await playlistCover('hidden-first', 3, OTHER))).toEqual(['a', 'b', 'c']);
    expect(uuids(await playlistCover('hidden-first', 3, null))).toEqual(['a', 'b', 'c']);
    expect(uuids(await playlistCover('hidden-first', 3, OWNER))).toEqual(['a', 'b', 'c']);
  });

  it('skips unlisted and moderation-hidden climbs for every viewer, the next climb taking their place', async () => {
    for (const viewerId of [OWNER, OTHER, null]) {
      expect(uuids(await playlistCover('browse', 1, viewerId)), String(viewerId)).toEqual(['a']);
    }
  });

  it('reads no further than the walk cap: a list led by that many skipped climbs shows no cover', async () => {
    expect(uuids(await playlistCover('at-cap', 1, OTHER))).toEqual(['a']);
    expect(await playlistCover('past-cap', 1, OTHER)).toEqual([]);
  });

  it('leaves playlistClimbs listing the climbs a cover skips', async () => {
    const reply = await run<{ playlistClimbs: { climbs: Array<{ uuid: string }> } }>(
      /* GraphQL */ `
        query Climbs($input: GetPlaylistClimbsInput!) {
          playlistClimbs(input: $input) {
            climbs {
              uuid
            }
          }
        }
      `,
      { input: { playlistId: `${PREFIX}browse` } },
      OWNER,
    );
    expect(uuids(reply.playlistClimbs.climbs)).toEqual(['unlisted', 'hidden', 'a']);
  });

  it('shows a private spray wall’s climb to the wall’s owner only', async () => {
    expect(uuids(await playlistCover('spray', 3, OWNER))).toEqual(['spray']);
    expect(await playlistCover('spray', 3, OTHER)).toEqual([]);
    expect(await playlistCover('spray', 3, null)).toEqual([]);
  });

  it('never shows a Quantum climb on a model that is not released', async () => {
    expect(uuids(await playlistCover('quantum', 3, OWNER))).toEqual(['quantum-out']);
    expect(uuids(await playlistCover('quantum', 3, OTHER))).toEqual(['quantum-out']);
  });

  it('returns [] for an empty playlist and for one whose climbs the viewer may not see', async () => {
    expect(await playlistCover('empty', 3, OWNER)).toEqual([]);
    expect(await playlistCover('only-hidden', 3, OTHER)).toEqual([]);
  });

  it('clamps limit to 1-3 and defaults to 1', async () => {
    const reply = await run<{
      playlist: Record<'byDefault' | 'nulled' | 'zero' | 'negative' | 'two' | 'many', Array<{ uuid: string }>>;
    }>(
      /* GraphQL */ `
        query Clamp($id: ID!) {
          playlist(playlistId: $id) {
            byDefault: coverClimbs {
              uuid
            }
            nulled: coverClimbs(limit: null) {
              uuid
            }
            zero: coverClimbs(limit: 0) {
              uuid
            }
            negative: coverClimbs(limit: -4) {
              uuid
            }
            two: coverClimbs(limit: 2) {
              uuid
            }
            many: coverClimbs(limit: 50) {
              uuid
            }
          }
        }
      `,
      // No position ties here, so limit 2 has one answer whatever the plan; and four
      // climbs the other climber may see, so the cap at 3 shows.
      { id: `${PREFIX}hidden-first` },
      OTHER,
    );
    expect(uuids(reply.playlist.byDefault)).toEqual(['a']);
    expect(uuids(reply.playlist.nulled)).toEqual(['a']);
    expect(uuids(reply.playlist.zero)).toEqual(['a']);
    expect(uuids(reply.playlist.negative)).toEqual(['a']);
    expect(uuids(reply.playlist.two)).toEqual(['a', 'b']);
    expect(uuids(reply.playlist.many)).toEqual(['a', 'b', 'c']);
  });

  it('clampCoverClimbLimit keeps a limit inside 1-3', () => {
    expect([undefined, null, Number.NaN, -1, 0, 1, 2, 3, 4, 99].map(clampCoverClimbLimit)).toEqual([
      1, 1, 1, 1, 1, 1, 2, 3, 3, 3,
    ]);
  });

  it('keeps two viewers resolving in the same tick apart: the owner’s private wall never reaches the other', async () => {
    const select = vi.spyOn(db, 'select');
    const parents = [{ id: id('spray') }, { id: id('ordered') }];
    // graphql-js starts every list item's field in one synchronous pass; two
    // requests can land in the same pass too.
    const [ownerCovers, otherCovers] = await Promise.all([
      Promise.all(parents.map((parent) => playlistFieldResolvers.coverClimbs(parent, { limit: 1 }, viewer(OWNER)))),
      Promise.all(parents.map((parent) => playlistFieldResolvers.coverClimbs(parent, { limit: 1 }, viewer(OTHER)))),
    ]);
    expect(ownerCovers.map(uuids)).toEqual([['spray'], ['a']]);
    expect(otherCovers.map(uuids)).toEqual([[], ['a']]);
    // One query per viewer, each answering both playlists.
    expect(coverSelects(select)).toBe(2);
  });

  it('keeps two limits resolving in the same tick apart', async () => {
    const parent = { id: id('ordered') };
    const [one, three] = await Promise.all([
      playlistFieldResolvers.coverClimbs(parent, { limit: 1 }, viewer(OTHER)),
      playlistFieldResolvers.coverClimbs(parent, { limit: 3 }, viewer(OTHER)),
    ]);
    expect(uuids(one)).toEqual(['a']);
    expect(uuids(three)).toEqual(['a', 'b', 'c']);
  });
});

const DISCOVER = /* GraphQL */ `
  query Discover($input: DiscoverPlaylistsInput!, $withCovers: Boolean!) {
    discoverPlaylists(input: $input) {
      playlists {
        uuid
        coverClimbs(limit: 3) @include(if: $withCovers) {
          uuid
        }
      }
    }
  }
`;

type DiscoverReply = {
  discoverPlaylists: { playlists: Array<{ uuid: string; coverClimbs?: Array<{ uuid: string }> }> };
};

const USER_PLAYLISTS = /* GraphQL */ `
  query Mine($input: GetUserPlaylistsInput!, $withCovers: Boolean!) {
    userPlaylists(input: $input) {
      uuid
      coverClimbs @include(if: $withCovers) {
        uuid
      }
    }
  }
`;

type UserPlaylistsReply = { userPlaylists: Array<{ uuid: string; coverClimbs?: Array<{ uuid: string }> }> };

describe('coverClimbs on a page of playlists', () => {
  const discoverInput = { boardType: 'kilter', creatorIds: [OWNER], pageSize: 50 };

  it('reads every DiscoverablePlaylist cover on a discover page with one query', async () => {
    const select = vi.spyOn(db, 'select');
    const reply = await run<DiscoverReply>(DISCOVER, { input: discoverInput, withCovers: true }, OTHER);
    const byUuid = new Map(
      reply.discoverPlaylists.playlists.map((playlist) => [playlist.uuid, uuids(playlist.coverClimbs ?? [])]),
    );
    expect(byUuid.get(`${PREFIX}ordered`)).toEqual(['a', 'b', 'c']);
    expect(byUuid.get(`${PREFIX}hidden-first`)).toEqual(['a', 'b', 'c']);
    // Discover leaves empty lists out; one whose climbs the viewer cannot see stays, coverless.
    expect(byUuid.get(`${PREFIX}only-hidden`)).toEqual([]);
    expect(reply.discoverPlaylists.playlists.length).toBeGreaterThanOrEqual(3);
    expect(coverSelects(select)).toBe(1);
  });

  it('draws no covers, and fails nothing else, when the cover lookup throws', async () => {
    const realSelect = db.select.bind(db);
    vi.spyOn(db, 'select').mockImplementation(((fields?: Record<string, unknown>) => {
      if (fields && 'playlistId' in fields && 'compatibleSizeIds' in fields && 'frames' in fields) {
        throw new Error('cover lookup down');
      }
      return realSelect(fields as never);
    }) as unknown as typeof db.select);
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => logger);

    const reply = await run<DiscoverReply>(DISCOVER, { input: discoverInput, withCovers: true }, OTHER);

    expect(reply.discoverPlaylists.playlists.length).toBeGreaterThanOrEqual(3);
    expect(reply.discoverPlaylists.playlists.map((playlist) => playlist.coverClimbs)).toEqual(
      reply.discoverPlaylists.playlists.map(() => []),
    );
    // Once for the page, not once per playlist, and with the error so it reaches Sentry.
    // winston's typings name only the one-argument overload; the call passes two.
    const coverLogs = (logged.mock.calls as unknown[][]).filter(([message]) =>
      String(message).includes('[coverClimbs]'),
    );
    expect(coverLogs).toHaveLength(1);
    expect(coverLogs[0]?.[1]).toBeInstanceOf(Error);
  });

  it('runs no cover query when a discover page does not ask for covers', async () => {
    const select = vi.spyOn(db, 'select');
    const reply = await run<DiscoverReply>(DISCOVER, { input: discoverInput, withCovers: false }, OTHER);
    expect(reply.discoverPlaylists.playlists.length).toBeGreaterThanOrEqual(3);
    expect(reply.discoverPlaylists.playlists.every((playlist) => playlist.coverClimbs === undefined)).toBe(true);
    expect(coverSelects(select)).toBe(0);
  });

  it('reads every Playlist cover in the owner’s list with one query', async () => {
    const select = vi.spyOn(db, 'select');
    const reply = await run<UserPlaylistsReply>(
      USER_PLAYLISTS,
      { input: { boardType: 'kilter', layoutId: 1 }, withCovers: true },
      OWNER,
    );
    const byUuid = new Map(reply.userPlaylists.map((playlist) => [playlist.uuid, uuids(playlist.coverClimbs ?? [])]));
    expect(byUuid.get(`${PREFIX}ordered`)).toEqual(['a']);
    expect(byUuid.get(`${PREFIX}hidden-first`)).toEqual(['a']);
    expect(byUuid.get(`${PREFIX}empty`)).toEqual([]);
    expect(coverSelects(select)).toBe(1);
  });

  it('runs no cover query when the owner’s list does not ask for covers', async () => {
    const select = vi.spyOn(db, 'select');
    const reply = await run<UserPlaylistsReply>(
      USER_PLAYLISTS,
      { input: { boardType: 'kilter', layoutId: 1 }, withCovers: false },
      OWNER,
    );
    expect(reply.userPlaylists.length).toBeGreaterThanOrEqual(4);
    expect(coverSelects(select)).toBe(0);
  });

  it('resolves on search results too', async () => {
    const reply = await run<{
      searchPlaylists: { playlists: Array<{ uuid: string; coverClimbs: Array<{ uuid: string }> }> };
    }>(
      /* GraphQL */ `
        query Search($input: SearchPlaylistsInput!) {
          searchPlaylists(input: $input) {
            playlists {
              uuid
              coverClimbs(limit: 3) {
                uuid
              }
            }
          }
        }
      `,
      { input: { query: 'Cover ordered', boardType: 'kilter' } },
      OTHER,
    );
    const ordered = reply.searchPlaylists.playlists.find((playlist) => playlist.uuid === `${PREFIX}ordered`);
    expect(ordered && uuids(ordered.coverClimbs)).toEqual(['a', 'b', 'c']);
  });
});
