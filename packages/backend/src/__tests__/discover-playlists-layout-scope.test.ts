/**
 * Discover's layout scope for playlists with no layout of their own (#8387).
 *
 * Aurora and Kilter circuit syncs write `playlists.layout_id = NULL`, and the
 * discovery queries used to read NULL as "every layout", so a Kilter Homewall
 * climber was shown circuits set on the Original. A null-layout playlist is
 * now on a layout only when `playlist_layout_summaries` says more than half of
 * its catalog climbs are on it. End to end against the real test Postgres.
 */
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { eq, like, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import {
  pickMajorityLayouts,
  refreshAllPlaylistGradeSummaries,
  refreshPlaylistGradeSummariesFor,
} from '@boardsesh/db/queries';
import { db } from '../db/client';
import { playlistQueries } from '../graphql/resolvers/playlists/queries';
import { playlistMutations } from '../graphql/resolvers/playlists/mutations';

const BOARD = 'kilter';
const PREFIX = 'pls-test-';
const OWNER_ID = 'user-123'; // seeded by setup.ts
const ORIGINAL = 1;
const HOMEWALL = 8;
const THIRD_LAYOUT = 9;

const climb = (name: string) => PREFIX + name;

function makeCtx(overrides: Partial<ConnectionContext> = {}): ConnectionContext {
  return {
    connectionId: 'conn-1',
    isAuthenticated: true,
    userId: OWNER_ID,
    sessionId: null,
    boardPath: null,
    controllerId: null,
    controllerApiKey: null,
    ...overrides,
  } as ConnectionContext;
}

const signedOut = makeCtx({ isAuthenticated: false, userId: undefined });

/** Catalog climbs on a layout. */
async function insertCatalogClimbs(layoutId: number, names: string[]) {
  await db.insert(dbSchema.boardClimbs).values(
    names.map((name) => ({
      uuid: climb(name),
      boardType: BOARD,
      layoutId,
      setterUsername: 'setter',
      name,
      frames: 'p1r12',
      framesCount: 1,
      isDraft: false,
      isListed: true,
      edgeLeft: 10,
      edgeRight: 100,
      edgeBottom: 10,
      edgeTop: 150,
    })),
  );
}

/**
 * A public playlist holding these climbs. `layoutId: null` and null angles are
 * what the Aurora and Kilter circuit syncs write.
 */
async function createPlaylist(uuid: string, layoutId: number | null, climbNames: string[]): Promise<bigint> {
  const [playlist] = await db
    .insert(dbSchema.playlists)
    .values({
      uuid,
      boardType: BOARD,
      layoutId,
      name: uuid,
      isPublic: true,
      ...(layoutId === null ? { auroraType: 'circuits', auroraId: uuid } : {}),
    })
    .returning({ id: dbSchema.playlists.id });
  await db.insert(dbSchema.playlistOwnership).values({ playlistId: playlist.id, userId: OWNER_ID, role: 'owner' });
  if (climbNames.length > 0) {
    await db.insert(dbSchema.playlistClimbs).values(
      climbNames.map((name, position) => ({
        playlistId: playlist.id,
        climbUuid: climb(name),
        angle: null,
        position,
      })),
    );
  }
  return playlist.id;
}

async function layoutSummaryOf(playlistId: bigint) {
  const [row] = await db
    .select()
    .from(dbSchema.playlistLayoutSummaries)
    .where(eq(dbSchema.playlistLayoutSummaries.playlistId, playlistId));
  return row ?? null;
}

async function discoverOn(layoutId: number | undefined): Promise<string[]> {
  const result = await playlistQueries.discoverPlaylists(
    null,
    { input: { boardType: BOARD, ...(layoutId === undefined ? {} : { layoutId }), pageSize: 50 } },
    signedOut,
  );
  expect(result.totalCount).toBe(result.playlists.length);
  return (result.playlists as Array<{ uuid: string }>).map((playlist) => playlist.uuid).sort();
}

async function creatorCountOn(layoutId: number): Promise<number> {
  const creators = (await playlistQueries.playlistCreators(
    null,
    { input: { boardType: BOARD, layoutId } },
    signedOut,
  )) as Array<{ userId: string; playlistCount: number }>;
  return creators.find((creator) => creator.userId === OWNER_ID)?.playlistCount ?? 0;
}

describe('discover layout scope for playlists with no layout', () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE playlist_climbs, playlist_ownership, playlists RESTART IDENTITY CASCADE`);
    // The alias rows cascade with their canonical climbs.
    await db.delete(dbSchema.boardClimbs).where(like(dbSchema.boardClimbs.uuid, `${PREFIX}%`));
    await insertCatalogClimbs(ORIGINAL, ['orig-0', 'orig-1', 'orig-2', 'orig-3']);
    await insertCatalogClimbs(HOMEWALL, ['home-0', 'home-1', 'home-2']);
    await insertCatalogClimbs(THIRD_LAYOUT, ['third-0']);
  });

  it('shows a circuit on the layout its climbs are on and hides it on another', async () => {
    const circuit = await createPlaylist('original-circuit', null, ['orig-0', 'orig-1', 'orig-2']);
    await refreshAllPlaylistGradeSummaries(db);

    expect(await layoutSummaryOf(circuit)).toMatchObject({
      layoutId: ORIGINAL,
      layoutClimbCount: 3,
      catalogClimbCount: 3,
    });
    expect(await discoverOn(ORIGINAL)).toEqual(['original-circuit']);
    expect(await discoverOn(HOMEWALL)).toEqual([]);
    // Without a layout the board-wide list still has it.
    expect(await discoverOn(undefined)).toEqual(['original-circuit']);
    expect(await creatorCountOn(ORIGINAL)).toBe(1);
    expect(await creatorCountOn(HOMEWALL)).toBe(0);
  });

  it('shows a multi-layout circuit only on the layout holding more than half of its climbs', async () => {
    const mostlyOriginal = await createPlaylist('mostly-original', null, ['orig-0', 'orig-1', 'orig-2', 'home-0']);
    const evenSplit = await createPlaylist('even-split', null, ['orig-0', 'orig-1', 'home-0', 'home-1']);
    // 2 / 2 / 1 over three layouts: the largest share is not past half.
    const threeWays = await createPlaylist('three-ways', null, ['orig-0', 'orig-1', 'home-0', 'home-1', 'third-0']);
    await refreshAllPlaylistGradeSummaries(db);

    expect(await layoutSummaryOf(mostlyOriginal)).toMatchObject({
      layoutId: ORIGINAL,
      layoutClimbCount: 3,
      catalogClimbCount: 4,
    });
    expect(await layoutSummaryOf(evenSplit)).toBeNull();
    expect(await layoutSummaryOf(threeWays)).toBeNull();

    expect(await discoverOn(ORIGINAL)).toEqual(['mostly-original']);
    expect(await discoverOn(HOMEWALL)).toEqual([]);
    expect(await discoverOn(THIRD_LAYOUT)).toEqual([]);
    expect(await discoverOn(undefined)).toEqual(['even-split', 'mostly-original', 'three-ways']);
  });

  it('puts an empty circuit, or one whose climbs are not in the catalog, on no layout', async () => {
    const empty = await createPlaylist('empty-circuit', null, []);
    const unknown = await createPlaylist('unknown-climbs', null, ['not-in-catalog-0', 'not-in-catalog-1']);
    await refreshAllPlaylistGradeSummaries(db);

    expect(await layoutSummaryOf(empty)).toBeNull();
    expect(await layoutSummaryOf(unknown)).toBeNull();
    expect(await discoverOn(ORIGINAL)).toEqual([]);
    // An empty playlist was never discoverable; one with climbs still is board-wide.
    expect(await discoverOn(undefined)).toEqual(['unknown-climbs']);
  });

  it('counts climbs missing from the catalog on no layout, not against the majority', async () => {
    const circuit = await createPlaylist('partly-unknown', null, ['home-0', 'not-in-catalog-0', 'not-in-catalog-1']);
    await refreshAllPlaylistGradeSummaries(db);

    expect(await layoutSummaryOf(circuit)).toMatchObject({
      layoutId: HOMEWALL,
      layoutClimbCount: 1,
      catalogClimbCount: 1,
    });
    expect(await discoverOn(HOMEWALL)).toEqual(['partly-unknown']);
  });

  it('keeps a playlist made for a layout on that layout, whatever its climbs', async () => {
    await createPlaylist('made-on-homewall', HOMEWALL, ['orig-0', 'orig-1']);
    await refreshAllPlaylistGradeSummaries(db);

    expect(await discoverOn(HOMEWALL)).toEqual(['made-on-homewall']);
    expect(await discoverOn(ORIGINAL)).toEqual([]);
  });

  it("counts a climb saved under an alias uuid on its canonical climb's layout", async () => {
    await db.insert(dbSchema.boardClimbAliases).values([
      { boardType: BOARD, aliasUuid: climb('alias-home-0'), canonicalUuid: climb('home-0'), source: 'test' },
      { boardType: BOARD, aliasUuid: climb('alias-home-1'), canonicalUuid: climb('home-1'), source: 'test' },
    ]);
    const circuit = await createPlaylist('aliased', null, ['alias-home-0', 'alias-home-1', 'orig-0']);
    await refreshPlaylistGradeSummariesFor(db, [circuit]);

    expect(await layoutSummaryOf(circuit)).toMatchObject({ layoutId: HOMEWALL, layoutClimbCount: 2 });
    expect(await discoverOn(HOMEWALL)).toEqual(['aliased']);
  });

  it("follows a synced circuit's climbs: the daily refresh moves it, and a climb change moves it at once", async () => {
    // The circuit sync writes the playlist and its climbs without the
    // mutations, so a fresh circuit is on no layout until the daily job.
    const circuit = await createPlaylist('synced-circuit', null, ['orig-0', 'orig-1']);
    expect(await discoverOn(ORIGINAL)).toEqual([]);

    const firstRun = await refreshAllPlaylistGradeSummaries(db);
    expect(firstRun).toMatchObject({ layoutWritten: 1, layoutDeleted: 0, completed: true });
    expect(await discoverOn(ORIGINAL)).toEqual(['synced-circuit']);

    // An unchanged night writes nothing.
    expect(await refreshAllPlaylistGradeSummaries(db)).toMatchObject({ layoutWritten: 0, layoutDeleted: 0 });

    // A re-sync replaces the circuit's climbs with Homewall ones.
    await db.delete(dbSchema.playlistClimbs).where(eq(dbSchema.playlistClimbs.playlistId, circuit));
    await db.insert(dbSchema.playlistClimbs).values(
      ['home-0', 'home-1', 'home-2'].map((name, position) => ({
        playlistId: circuit,
        climbUuid: climb(name),
        angle: null,
        position,
      })),
    );
    expect(await refreshAllPlaylistGradeSummaries(db)).toMatchObject({ layoutWritten: 1 });
    expect(await discoverOn(ORIGINAL)).toEqual([]);
    expect(await discoverOn(HOMEWALL)).toEqual(['synced-circuit']);

    // Adding Original climbs in Boardsesh recomputes on the spot: 3 Homewall
    // vs 3 Original has no majority, so it leaves Homewall too.
    const ctx = makeCtx();
    for (const name of ['orig-0', 'orig-1', 'orig-2']) {
      await playlistMutations.addClimbToPlaylist(
        null,
        { input: { playlistId: 'synced-circuit', climbUuid: climb(name), angle: 40 } },
        ctx,
      );
    }
    expect(await layoutSummaryOf(circuit)).toBeNull();
    expect(await discoverOn(HOMEWALL)).toEqual([]);

    await playlistMutations.addClimbToPlaylist(
      null,
      { input: { playlistId: 'synced-circuit', climbUuid: climb('orig-3'), angle: 40 } },
      ctx,
    );
    expect(await layoutSummaryOf(circuit)).toMatchObject({ layoutId: ORIGINAL, layoutClimbCount: 4 });
    expect(await discoverOn(ORIGINAL)).toEqual(['synced-circuit']);
  });

  it("still lists a circuit in its owner's own playlists on every layout", async () => {
    await createPlaylist('owners-circuit', null, ['orig-0', 'orig-1']);
    await refreshAllPlaylistGradeSummaries(db);

    const onHomewall = (await playlistQueries.userPlaylists(
      null,
      { input: { boardType: BOARD, layoutId: HOMEWALL } },
      makeCtx(),
    )) as Array<{ uuid: string }>;
    expect(onHomewall.map((playlist) => playlist.uuid)).toContain('owners-circuit');
  });
});

describe('pickMajorityLayouts', () => {
  const count = (playlistId: number, layoutId: number, climbCount: number) => ({
    playlistId: BigInt(playlistId),
    boardType: BOARD,
    layoutId,
    climbCount,
  });

  it('keeps only a layout holding more than half of the catalog climbs', () => {
    expect(pickMajorityLayouts([count(1, 8, 3), count(1, 1, 1), count(2, 1, 2), count(2, 8, 2)])).toEqual([
      { playlistId: 1n, boardType: BOARD, layoutId: 8, layoutClimbCount: 3, catalogClimbCount: 4 },
    ]);
  });

  it('returns nothing for no counts', () => {
    expect(pickMajorityLayouts([])).toEqual([]);
  });
});
