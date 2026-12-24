import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '@boardsesh/db/client';
import { syncKilterCatalog, type KilterReferencePull } from '@boardsesh/kilter-sync/sync';

/**
 * Full and incremental Kilter refreshes against Postgres, with only Kilter's
 * HTTP API replaced: the writer lease, the saved statistics and the checkpoint.
 */
const database = createDb();
const LAYOUT_ID = 990_501;
const PRODUCT = 'Psync Refresh Product';
const LAYOUT = 'psync-refresh-plu';
/** Another size of the same board, read only by the tests that list it. */
const OTHER_LAYOUT = 'psync-refresh-plu-2';
const HOLES = [990_511, 990_512, 990_513];
const PLACEMENTS = [990_521, 990_522, 990_523];
/** Every uuid here starts with this, stored the way Kilter first sent it. */
const PREFIX = 'PSYNCREFRESH';
const [CLIMB, DUPLICATE, LATER, DRAFT] = ['A', 'B', 'C', 'D'].map((letter) => `${PREFIX}${letter}`);
const START_TO_FINISH = `h${HOLES[0]}p12h${HOLES[1]}p14`;
const VIA_MIDDLE = `h${HOLES[0]}p12h${HOLES[2]}p13h${HOLES[1]}p14`;
const MIDDLE_ONLY = `h${HOLES[2]}p12h${HOLES[1]}p14`;

const edges = { edgeLeft: 0, edgeRight: 100, edgeBottom: 0, edgeTop: 150 };
const reference: KilterReferencePull = {
  products: [],
  productLayouts: [{ productLayoutUuid: LAYOUT, productName: PRODUCT, isListed: true, ...edges }],
  holds: [],
  difficultyGrades: [],
  gyms: [],
  walls: [],
};

function climb(climbUuid: string, overrides: Record<string, unknown> = {}) {
  return {
    climbUuid,
    climbConcat: START_TO_FINISH,
    name: `Climb ${climbUuid}`,
    description: '',
    ...edges,
    frameCount: 1,
    framesPace: 0,
    userUuid: null,
    username: 'psync-refresh-setter',
    productName: PRODUCT,
    productLayoutUuid: LAYOUT,
    allowMatch: true,
    isDraft: false,
    isListed: true,
    isDeleted: false,
    accumulatedHoldSetValue: null,
    origin: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function stat(climbUuid: string, ascentCount: number, overrides: Record<string, unknown> = {}) {
  return {
    climbUuid,
    angle: 40,
    ascentCount,
    currentDifficultyId: 20,
    difficultyAverage: 20,
    qualityAverage: 3,
    faUsername: null,
    faAt: null,
    ...overrides,
  };
}

/** One row of the change feed: the climb with one angle's statistic folded in. */
function change(row: ReturnType<typeof climb>, statistic?: ReturnType<typeof stat>) {
  if (!statistic) {
    return row;
  }
  const { angle, climbUuid: _climbUuid, ...fields } = statistic;
  return { ...row, ...fields, derivativeAngle: angle };
}

/** What Kilter answers, changed by each test. */
const kilter = {
  climbs: [] as unknown[],
  stats: [] as unknown[],
  otherClimbs: [] as unknown[],
  changes: [] as unknown[],
  deleted: ['psync-refresh-deleted'] as string[] | null,
  paths: [] as string[],
  onRequest: async (_path: string): Promise<void> => {},
};

function stubKilter() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const { pathname } = new URL(input);
      kilter.paths.push(pathname);
      await kilter.onRequest(pathname);
      const answers: Record<string, unknown> = {
        [`/api/climbs/all/${LAYOUT}`]: kilter.climbs,
        [`/api/climb-stat/all/${LAYOUT}`]: kilter.stats,
        [`/api/climbs/all/${OTHER_LAYOUT}`]: kilter.otherClimbs,
        [`/api/climb-stat/all/${OTHER_LAYOUT}`]: [],
        '/api/climbs/climbdetails/productName/edges': kilter.changes,
        '/api/climbs/delteduuids': kilter.deleted,
      };
      return answers[pathname] ? new Response(JSON.stringify(answers[pathname])) : new Response('', { status: 404 });
    }),
  );
}

const refresh = (
  mode: 'full' | 'incremental' | 'auto',
  options: { applyDeletions?: boolean; reference?: KilterReferencePull } = {},
) =>
  syncKilterCatalog({
    db: database,
    transaction: (work) => database.transaction(work),
    tokenProvider: async () => 'token',
    reference,
    suppressNotifications: true,
    mode,
    ...options,
  });

type StatsRow = { uuid: string; upstream: number; total: number; grade: number | null; synced: string | null };
async function shownStats(): Promise<Record<string, StatsRow>> {
  const rows = await database.execute<StatsRow>(sql`
    SELECT climb_uuid AS uuid, upstream_ascensionist_count::int AS upstream, ascensionist_count::int AS total,
           display_difficulty AS grade, upstream_synced_at::text AS synced
      FROM board_climb_stats WHERE climb_uuid LIKE ${`${PREFIX}%`} AND angle = 40`);
  return Object.fromEntries(rows.map((row) => [row.uuid, row]));
}

async function shownClimbs() {
  const rows = await database.execute<{ uuid: string; name: string; is_draft: boolean; is_listed: boolean }>(sql`
    SELECT uuid, name, is_draft, is_listed FROM board_climbs WHERE uuid LIKE ${`${PREFIX}%`} ORDER BY uuid`);
  return Object.fromEntries(rows.map((row) => [row.uuid, row]));
}

type Control = { started: string | null; completed: string | null; confirmed: string | null; released: boolean };
async function control(): Promise<Control> {
  const [row] = await database.execute<Control>(sql`
    SELECT baseline_started_at::text AS started, baseline_completed_at::text AS completed,
           confirmed_through::text AS confirmed, lease_until <= clock_timestamp() AS released
      FROM kilter_catalog_control`);
  return row;
}

async function cleanup() {
  await database.execute(sql`TRUNCATE kilter_catalog_control, kilter_catalog_layouts, kilter_catalog_source_stats`);
  const uuids = `${PREFIX}%`;
  await database.execute(sql`DELETE FROM board_climb_stats WHERE climb_uuid LIKE ${uuids}`);
  await database.execute(sql`DELETE FROM board_climb_holds WHERE climb_uuid LIKE ${uuids}`);
  await database.execute(sql`DELETE FROM board_climb_aliases WHERE canonical_uuid LIKE ${uuids}`);
  await database.execute(sql`DELETE FROM board_climb_ingest_skips WHERE climb_uuid LIKE ${uuids}`);
  await database.execute(sql`DELETE FROM board_climbs WHERE uuid LIKE ${uuids}`);
  await database.execute(sql`DELETE FROM board_layout_aliases WHERE layout_uuid IN (${LAYOUT}, ${OTHER_LAYOUT})`);
  await database.execute(sql`DELETE FROM board_placements WHERE board_type = 'kilter' AND layout_id = ${LAYOUT_ID}`);
  await database.execute(sql`DELETE FROM board_holes WHERE board_type = 'kilter' AND product_id = ${LAYOUT_ID}`);
  await database.execute(sql`DELETE FROM board_layouts WHERE board_type = 'kilter' AND id = ${LAYOUT_ID}`);
  await database.execute(sql`DELETE FROM board_products WHERE board_type = 'kilter' AND id = ${LAYOUT_ID}`);
}

beforeEach(async () => {
  await cleanup();
  await database.execute(sql`
    INSERT INTO board_products (board_type, id, name, is_listed) VALUES ('kilter', ${LAYOUT_ID}, ${PRODUCT}, true)`);
  await database.execute(sql`
    INSERT INTO board_layouts (board_type, id, product_id, name, is_listed, is_mirrored)
    VALUES ('kilter', ${LAYOUT_ID}, ${LAYOUT_ID}, 'Psync Refresh Layout', true, false)`);
  for (const [index, hole] of HOLES.entries()) {
    await database.execute(sql`
      INSERT INTO board_holes (board_type, id, product_id, name, x, y, mirror_group)
      VALUES ('kilter', ${hole}, ${LAYOUT_ID}, ${`R${index}`}, ${index * 8}, 8, 0)`);
    await database.execute(sql`
      INSERT INTO board_placements (board_type, id, layout_id, hole_id, set_id)
      VALUES ('kilter', ${PLACEMENTS[index]}, ${LAYOUT_ID}, ${hole}, 1)`);
  }
  Object.assign(kilter, {
    climbs: [climb(CLIMB), climb(DUPLICATE)],
    stats: [stat(CLIMB, 10), stat(DUPLICATE, 5, { currentDifficultyId: 25 })],
    otherClimbs: [],
    changes: [],
    deleted: ['psync-refresh-deleted'],
    paths: [],
    onRequest: async () => {},
  });
  stubKilter();
});
afterEach(() => {
  vi.unstubAllGlobals();
});
afterAll(cleanup);

describe('a full Kilter import', () => {
  it('sums the climbs that share holds, publishes its baseline and frees the lease', async () => {
    await refresh('full');

    expect(Object.keys(await shownClimbs())).toEqual([CLIMB]);
    // The climb's own grade wins over its duplicate's.
    expect((await shownStats())[CLIMB]).toMatchObject({ upstream: 15, total: 15, grade: 20 });
    const saved = await control();
    expect(saved.confirmed).not.toBeNull();
    expect(saved.completed).not.toBeNull();
    expect(saved.released).toBe(true);
  });

  it('lowers a count Kilter lowered, and one whose statistic it stopped serving', async () => {
    await refresh('full');
    kilter.stats = [stat(CLIMB, 4)];
    await refresh('full');
    expect((await shownStats())[CLIMB]).toMatchObject({ upstream: 4, total: 4 });
  });

  it('keeps the counts when far too many statistics are missing', async () => {
    await refresh('full');
    await database.execute(sql`
      INSERT INTO kilter_catalog_source_stats (source_uuid, angle, canonical_uuid, payload)
      SELECT ${DUPLICATE.toLowerCase()}, series, ${CLIMB},
             jsonb_build_object('climbUuid', ${DUPLICATE.toLowerCase()}::text, 'angle', series, 'ascentCount', 1)
        FROM generate_series(1001, 2001) AS series`);
    await refresh('full');
    const [{ kept }] = await database.execute<{ kept: number }>(sql`
      SELECT sum(upstream_ascensionist_count)::int AS kept FROM board_climb_stats
       WHERE climb_uuid = ${CLIMB} AND angle > 1000`);
    expect(kept).toBe(1001);
  });

  it('keeps counting a duplicate Kilter no longer lists, also when nothing was saved for it yet', async () => {
    await refresh('full');
    await database.execute(sql`TRUNCATE kilter_catalog_source_stats`);
    kilter.climbs = [climb(CLIMB), climb(DUPLICATE, { isListed: false })];
    await refresh('full');
    expect((await shownStats())[CLIMB].upstream).toBe(15);

    kilter.changes = [change(climb(DUPLICATE, { isListed: false }), stat(DUPLICATE, 8))];
    await refresh('incremental');
    expect((await shownStats())[CLIMB].upstream).toBe(18);
  });

  it.each([
    ['its layout answers without statistics', { stats: [] }],
    ['its climb is not in the answer', { climbs: [climb(CLIMB)], stats: [stat(CLIMB, 10)] }],
  ])('keeps a count when %s', async (_case, answer) => {
    await refresh('full');
    Object.assign(kilter, answer);
    await refresh('full');
    expect((await shownStats())[CLIMB].upstream).toBe(15);
  });

  it.each(['full', 'incremental'] as const)('drops the ascents of a deleted duplicate (%s)', async (mode) => {
    await refresh('full');
    // Kilter goes on serving the climb and its statistic after deleting it.
    kilter.climbs = [climb(CLIMB), climb(DUPLICATE, { isDeleted: true })];
    kilter.deleted = [DUPLICATE];
    await database.execute(sql`
      UPDATE kilter_catalog_control SET confirmed_through = confirmed_through - interval '7 hours'`);
    await refresh(mode, { applyDeletions: true });
    expect((await shownStats())[CLIMB]).toMatchObject({ upstream: 10, total: 10, grade: 20 });
    await refresh('full');
    expect((await shownStats())[CLIMB].upstream).toBe(10);
  });

  it('does not take a deleted duplicate back when Kilter goes on listing it', async () => {
    await refresh('full');
    kilter.deleted = [DUPLICATE];
    // The change feed never says that a climb is deleted.
    kilter.changes = [change(climb(DUPLICATE), stat(DUPLICATE, 6))];
    await refresh('full', { applyDeletions: true });
    expect((await shownStats())[CLIMB].upstream).toBe(10);
    await refresh('incremental');
    expect((await shownStats())[CLIMB].upstream).toBe(10);
  });

  it('does not take in a duplicate that was deleted before the first import', async () => {
    kilter.deleted = [DUPLICATE];
    kilter.changes = [change(climb(DUPLICATE), stat(DUPLICATE, 6))];
    await refresh('full', { applyDeletions: true });
    expect((await shownStats())[CLIMB].upstream).toBe(10);
  });

  it('keeps refreshing counts while the deletion list is down, also with a new climb', async () => {
    await refresh('full');
    kilter.deleted = null;
    kilter.changes = [
      change(climb(CLIMB), stat(CLIMB, 11)),
      change(climb(LATER, { climbConcat: VIA_MIDDLE }), stat(LATER, 2)),
    ];
    await refresh('incremental');
    const stats = await shownStats();
    expect([stats[CLIMB].upstream, stats[LATER].upstream]).toEqual([16, 2]);
  });

  it('keeps a count when another size of the board answers without statistics', async () => {
    await refresh('full');
    kilter.stats = [stat(CLIMB, 10)];
    kilter.otherClimbs = [climb(DUPLICATE, { productLayoutUuid: OTHER_LAYOUT })];
    const [layout] = reference.productLayouts;
    const bothSizes = { ...reference, productLayouts: [layout, { ...layout, productLayoutUuid: OTHER_LAYOUT }] };
    await refresh('full', { reference: bothSizes });
    expect((await shownStats())[CLIMB].upstream).toBe(15);
  });

  it('leaves a duplicate with the same climb when another one gets the same holds', async () => {
    kilter.climbs = [climb(CLIMB), climb(DUPLICATE), climb(LATER, { climbConcat: VIA_MIDDLE })];
    kilter.stats = [stat(CLIMB, 10), stat(DUPLICATE, 5), stat(LATER, 2)];
    await refresh('full');
    kilter.climbs = [climb(CLIMB), climb(DUPLICATE), climb(LATER)];
    await refresh('full');
    // Rewriting the row moves it behind the other one in the table.
    await database.execute(sql`UPDATE board_climbs SET name = name || '!' WHERE uuid = ${CLIMB}`);
    kilter.climbs = [climb(LATER), climb(DUPLICATE), climb(CLIMB)];
    await refresh('full');
    const stats = await shownStats();
    expect([stats[CLIMB].upstream, stats[LATER].upstream]).toEqual([15, 2]);
  });

  it('leaves a duplicate with the climb it is saved under, when one with a lower uuid appears', async () => {
    kilter.climbs = [climb(LATER), climb(DUPLICATE)];
    kilter.stats = [stat(LATER, 2), stat(DUPLICATE, 5)];
    await refresh('full');
    await database.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, frames_count,
                                hold_fingerprint, is_listed, is_draft, synced)
      SELECT ${CLIMB}, board_type, layout_id, setter_username, name, frames, frames_count, hold_fingerprint, true, false, true
        FROM board_climbs WHERE uuid = ${LATER}`);
    await refresh('full');
    const stats = await shownStats();
    expect(stats[LATER].upstream).toBe(7);
    expect(stats[CLIMB]).toBeUndefined();

    // Folding onto a hidden climb would list it again, next to its listed twin.
    await database.execute(sql`UPDATE board_climbs SET is_listed = false WHERE uuid = ${LATER}`);
    kilter.climbs = [climb(DUPLICATE)];
    kilter.deleted = [LATER];
    await refresh('full', { applyDeletions: true });
    expect((await shownClimbs())[LATER].is_listed).toBe(false);
    expect((await shownStats())[CLIMB].upstream).toBe(5);
  });

  it('leaves the published baseline in use when a later import stops half way', async () => {
    await refresh('full');
    const before = await control();
    kilter.onRequest = async (path) => {
      if (path.startsWith('/api/climb-stat/')) {
        throw new Error('connection reset');
      }
    };
    await expect(refresh('full')).rejects.toThrow('connection reset');
    const after = await control();
    expect(after).toMatchObject({ completed: before.completed, confirmed: before.confirmed, released: true });
    expect(after.started).not.toBe(before.started);
  });
});

describe('an incremental Kilter refresh', () => {
  beforeEach(async () => {
    await refresh('full');
    kilter.paths = [];
  });

  it('applies changed counts, a renamed climb and a new climb without reading a layout', async () => {
    const before = await control();
    const lowerCased = CLIMB.toLowerCase();
    kilter.changes = [
      change(climb(lowerCased, { name: 'Renamed' }), stat(lowerCased, 7)),
      change(climb(LATER, { climbConcat: VIA_MIDDLE }), stat(LATER, 2)),
    ];
    await refresh('incremental');

    expect(kilter.paths.filter((path) => path.includes('/all/'))).toEqual([]);
    const climbs = await shownClimbs();
    expect(Object.keys(climbs)).toEqual([CLIMB, LATER]);
    expect(climbs[CLIMB].name).toBe('Renamed');
    const stats = await shownStats();
    expect(stats[CLIMB]).toMatchObject({ upstream: 12, grade: 20 });
    expect(stats[LATER].upstream).toBe(2);
    expect((await control()).confirmed).not.toBe(before.confirmed);
  });

  it('moves the checkpoint and writes nothing else when nothing changed', async () => {
    const statsBefore = await shownStats();
    const before = await control();
    await refresh('auto');
    expect(await shownStats()).toEqual(statsBefore);
    const after = await control();
    expect(after.completed).toBe(before.completed);
    expect(after.confirmed).not.toBe(before.confirmed);
  });

  it('moves the counts of a duplicate whose holds changed to its own climb', async () => {
    kilter.changes = [change(climb(DUPLICATE, { climbConcat: VIA_MIDDLE }), stat(DUPLICATE, 6))];
    await refresh('incremental');
    const stats = await shownStats();
    expect(stats[CLIMB].upstream).toBe(10);
    expect(stats[DUPLICATE].upstream).toBe(6);
    const aliases = await database.execute<{ canonical: string }>(sql`
      SELECT canonical_uuid AS canonical FROM board_climb_aliases WHERE alias_uuid = ${DUPLICATE}`);
    expect(aliases.map((row) => row.canonical)).toEqual([DUPLICATE]);
  });

  it('never shows a statistic of a private draft', async () => {
    const draft = climb(DRAFT, { climbConcat: MIDDLE_ONLY, isDraft: true, isListed: false });
    kilter.changes = [change(draft, stat(DRAFT, 3))];
    await refresh('incremental');
    await refresh('incremental');
    expect((await shownClimbs())[DRAFT].is_draft).toBe(true);
    expect((await shownStats())[DRAFT]).toBeUndefined();
  });

  it('keeps Boardsesh ascents, and adds no row for an angle nobody has climbed', async () => {
    await database.execute(sql`
      UPDATE board_climb_stats SET boardsesh_ascensionist_count = 3, ascensionist_count = 18
       WHERE climb_uuid = ${CLIMB} AND angle = 40`);
    const nothing = { currentDifficultyId: null, difficultyAverage: null, qualityAverage: null };
    kilter.changes = [
      change(climb(CLIMB), stat(CLIMB, 0, nothing)),
      change(climb(CLIMB), stat(CLIMB, 0, { ...nothing, angle: 65 })),
    ];
    await refresh('incremental');
    expect((await shownStats())[CLIMB]).toMatchObject({ upstream: 5, total: 8 });
    const [{ rows }] = await database.execute<{ rows: number }>(sql`
      SELECT count(*)::int AS rows FROM board_climb_stats WHERE climb_uuid = ${CLIMB}`);
    expect(rows).toBe(1);
  });

  it('publishes a private draft, but only after reading the deletion list', async () => {
    kilter.changes = [climb(DRAFT, { climbConcat: MIDDLE_ONLY, isDraft: true, isListed: false })];
    await refresh('incremental');
    expect((await shownClimbs())[DRAFT]).toMatchObject({ is_draft: true, is_listed: false });
    const before = await control();

    kilter.changes = [change(climb(DRAFT, { climbConcat: MIDDLE_ONLY }), stat(DRAFT, 1))];
    kilter.deleted = null;
    await expect(refresh('incremental')).rejects.toMatchObject({ code: 'http' });
    expect((await shownClimbs())[DRAFT].is_draft).toBe(true);
    expect((await control()).confirmed).toBe(before.confirmed);

    kilter.deleted = ['psync-refresh-deleted'];
    await refresh('incremental');
    expect((await shownClimbs())[DRAFT]).toMatchObject({ is_draft: false, is_listed: true });
    expect((await shownStats())[DRAFT].upstream).toBe(1);
  });

  it('refuses a response it cannot read and asks for the same changes again', async () => {
    const before = await control();
    kilter.changes = [change(climb(CLIMB), stat(CLIMB, 99)), { climbUuid: DUPLICATE }];
    await expect(refresh('incremental')).rejects.toThrow('catalog delta row 1');
    expect((await shownStats())[CLIMB].upstream).toBe(15);
    expect((await control()).confirmed).toBe(before.confirmed);
  });
});

describe('the catalog writer lease', () => {
  it('turns away a second writer while one is running', async () => {
    let second: Promise<unknown> | undefined;
    kilter.onRequest = async (path) => {
      if (path.startsWith('/api/climbs/all/') && !second) {
        second = refresh('full').catch((error: unknown) => error);
        await second;
      }
    };
    await refresh('full');
    expect(await second).toMatchObject({ name: 'CatalogWriterLeaseLostError' });
    expect((await shownStats())[CLIMB].upstream).toBe(15);
  });

  it('writes nothing more once another writer has taken over', async () => {
    kilter.onRequest = async (path) => {
      if (path.startsWith('/api/climb-stat/')) {
        await database.execute(sql`
          UPDATE kilter_catalog_control SET owner_id = 'someone-else', lease_until = now() + interval '1 hour'`);
      }
    };
    await expect(refresh('full')).rejects.toMatchObject({ name: 'CatalogWriterLeaseLostError' });
    expect(await shownStats()).toEqual({});
    // Nor does it end the new owner's lease on its way out.
    expect(await control()).toMatchObject({ completed: null, released: false });
  });
});
