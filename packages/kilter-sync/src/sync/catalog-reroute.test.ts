import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName, type Table } from 'drizzle-orm';

import type { KilterCatalogStat } from '../api/kilter-rest';
import { KilterApiError } from '../api/errors';
import { catalogClimb, referencePull } from './__fixtures__/catalog';
import { fingerprintFromHolds } from './fingerprint';

// The REST layer and the three side-effect passes are mocked so a whole
// runCatalogPass cycle can run against a fake database. vi.hoisted keeps the
// mock objects out of the factory closures (Vitest 4 + typechecked test files).
const restMocks = vi.hoisted(() => ({
  fetchLayoutClimbs: vi.fn(),
  fetchLayoutClimbStats: vi.fn(),
  fetchDeletedClimbUuids: vi.fn(),
  fetchCuratedClimbStats: vi.fn(),
}));
const deletionMocks = vi.hoisted(() => ({ reconcileDeletions: vi.fn() }));
const locationMocks = vi.hoisted(() => ({ syncKilterLocations: vi.fn() }));
const notificationMocks = vi.hoisted(() => ({ createSetterSyncNotifications: vi.fn() }));

const curatedMocks = vi.hoisted(() => ({ applyCuratedBenchmarks: vi.fn() }));
vi.mock('../api/kilter-rest', () => restMocks);
vi.mock('./curated-benchmarks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./curated-benchmarks')>();
  curatedMocks.applyCuratedBenchmarks.mockImplementation(actual.applyCuratedBenchmarks);
  return { ...actual, applyCuratedBenchmarks: curatedMocks.applyCuratedBenchmarks };
});
vi.mock('./deletions', () => deletionMocks);
vi.mock('./locations-sync', () => locationMocks);
vi.mock('./notifications', () => notificationMocks);

const { runCatalogPass: runPass } = await import('./catalog-sync');
type PassArgs = Parameters<typeof runPass>[0];
/** Statistics have their own tests; here a pass only has to hand them over. */
const runCatalogPass = (args: Omit<PassArgs, 'applyStats'>) =>
  runPass({ ...args, applyStats: async () => ({ sent: 0, written: 0 }) });

const SOURCE_LAYOUT_ID = 1;
const TARGET_LAYOUT_ID = 8;
// 'h4000p12' places only on the Homewall layout, so a climb Kilter tags
// Original decodes nowhere but layout 8 — the live mis-tagging.
const SOURCE_CONCAT = 'h10p12';

type Rows = Array<Record<string, unknown>>;
/** Canned select results per table, consumed in call order; an Error throws. */
type TableQueues = Record<string, Array<Rows | Error>>;

/**
 * Minimal drizzle shim: selects are answered from a per-table queue (so the
 * assertions don't depend on the exact order of unrelated queries), and inserts
 * and updates are recorded rather than run.
 */
function createFakeDb(queues: TableQueues) {
  const inserts: Array<{ table: string; values: Rows }> = [];
  const updates: Array<{ table: string; values: Record<string, unknown> }> = [];
  const pending: TableQueues = Object.fromEntries(Object.entries(queues).map(([table, rows]) => [table, [...rows]]));

  function nextRows(table: Table): Rows {
    const next = pending[getTableName(table)]?.shift();
    if (next instanceof Error) {
      throw next;
    }
    return next ?? [];
  }

  function selectStub(rows: Rows) {
    const stub = {
      from: () => stub,
      where: () => stub,
      innerJoin: () => stub,
      leftJoin: () => stub,
      groupBy: () => stub,
      orderBy: () => stub,
      limit: () => stub,
      then: (onFulfilled: (rows: Rows) => unknown) => Promise.resolve(rows).then(onFulfilled),
    };
    return stub;
  }

  const insertResult = () => ({
    onConflictDoUpdate: () => Promise.resolve([]),
    onConflictDoNothing: () => ({ returning: () => Promise.resolve([]) }),
    returning: () => Promise.resolve([]),
    then: (onFulfilled: (rows: Rows) => unknown) => Promise.resolve([]).then(onFulfilled),
  });
  const writer = {
    insert: (table: Table) => ({
      values: (values: Rows | Record<string, unknown>) => {
        inserts.push({ table: getTableName(table), values: Array.isArray(values) ? values : [values] });
        return insertResult();
      },
      // insert().select(unnest …) carries its rows as SQL params; record the
      // write without them.
      select: () => {
        inserts.push({ table: getTableName(table), values: [] });
        return insertResult();
      },
    }),
    delete: () => ({ where: () => Promise.resolve([]) }),
    update: (table: Table) => ({
      set: (values: Record<string, unknown>) => {
        updates.push({ table: getTableName(table), values });
        const written = {
          where: () => written,
          returning: () => Promise.resolve(pending.updatedClimbs?.shift() ?? []),
          then: (onFulfilled: (rows: Rows) => unknown) => Promise.resolve([]).then(onFulfilled),
        };
        return written;
      },
    }),
    execute: () => Promise.resolve([]),
  };

  // Annotated rather than inferred: `transaction` hands the same object back to
  // its callback, and inferring that would be self-referential (TS7022).
  const db: Record<string, unknown> = {
    select: () => ({ from: (table: Table) => selectStub(nextRows(table)) }),
    ...writer,
  };
  db.transaction = (callback: (tx: unknown) => Promise<unknown>) => callback(db);
  return { db: db as unknown as PassArgs['db'], inserts, updates };
}

/** Catalogue tables every run reads before it reaches the interesting part. */
function baseQueues(overrides: TableQueues = {}): TableQueues {
  return {
    board_layouts: [
      [
        { id: SOURCE_LAYOUT_ID, productId: 1 },
        { id: TARGET_LAYOUT_ID, productId: 2 },
      ],
    ],
    board_products: [
      [
        { id: 1, name: 'Kilter Board Original' },
        { id: 2, name: 'Kilter Board Homewall' },
      ],
    ],
    board_layout_aliases: [
      [
        { layoutUuid: '27', layoutId: SOURCE_LAYOUT_ID },
        { layoutUuid: '17', layoutId: TARGET_LAYOUT_ID },
      ],
    ],
    board_climb_ingest_skips: [[]],
    // Preload order follows reference.productLayouts: layout 1, then layout 8.
    board_placements: [[{ holeId: 10, id: 100 }], [{ holeId: 4000, id: 900 }]],
    ...overrides,
    board_climbs: [[], ...(overrides.board_climbs ?? [])], // run-wide draft UUIDs, then layout reads
  };
}

function runCatalog(db: PassArgs['db']) {
  return runCatalogPass({
    db,
    tokenProvider: () => Promise.resolve('access-token'),
    reference: referencePull(),
    // Scoped run: only Original is pulled, while the preload still resolves both
    // layouts so the reroute resolver can see Homewall.
    layoutUuids: ['27'],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  restMocks.fetchLayoutClimbStats.mockResolvedValue([] as KilterCatalogStat[]);
  restMocks.fetchDeletedClimbUuids.mockResolvedValue([]);
  restMocks.fetchCuratedClimbStats.mockResolvedValue([]);
  locationMocks.syncKilterLocations.mockResolvedValue({});
  notificationMocks.createSetterSyncNotifications.mockResolvedValue(undefined);
  deletionMocks.reconcileDeletions.mockResolvedValue({});
});

describe('catalogue layout discovery', () => {
  it('reads climbs and stats for saved layouts when the complete stream drops product_layouts', async () => {
    const { db } = createFakeDb(baseQueues());
    restMocks.fetchLayoutClimbs
      .mockResolvedValueOnce([catalogClimb({ climbConcat: SOURCE_CONCAT })])
      .mockResolvedValue([]);
    const stream = vi.fn(async () => new Response('{"checkpoint_complete":{}}\n'));
    vi.stubGlobal('fetch', stream);
    try {
      const result = await runCatalogPass({ db, tokenProvider: async () => 'token' });
      expect(result.gripsLayoutsProcessed).toBe(2);
      expect(result.canonicalsInserted).toBe(1);
      expect(stream).toHaveBeenCalledOnce();
      expect(restMocks.fetchLayoutClimbs.mock.calls.map((call) => call[1])).toEqual(['27', '17']);
      expect(restMocks.fetchLayoutClimbStats.mock.calls.map((call) => call[1])).toEqual(['27', '17']);
      expect(locationMocks.syncKilterLocations).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['truncated', '{"data":{"data":[]}}\n', 200, 'powersync'],
    ['malformed', 'bad line\n{"checkpoint_complete":{}}\n', 200, 'powersync'],
    ['unauthorized', '', 401, 'unauthorized'],
    ['rate limited', '', 429, 'rate_limited'],
  ] as const)('does not replace a %s stream with stored aliases', async (_, body, status, code) => {
    const { db } = createFakeDb(baseQueues());
    vi.stubGlobal('fetch', async () => new Response(body, { status }));
    try {
      await expect(runCatalogPass({ db, tokenProvider: async () => 'token' })).rejects.toMatchObject({ code });
      expect(restMocks.fetchLayoutClimbs).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refuses an empty catalogue when there are no mappings', async () => {
    const { db } = createFakeDb(baseQueues({ board_layout_aliases: [[]] }));
    await expect(
      runCatalogPass({
        db,
        tokenProvider: async () => 'token',
        reference: { ...referencePull(), productLayouts: [] },
      }),
    ).rejects.toThrow(/No mapped Kilter layouts/);
    expect(restMocks.fetchDeletedClimbUuids).not.toHaveBeenCalled();
  });

  it('uses saved endpoints for a partial feed and leaves locations alone', async () => {
    const { db } = createFakeDb(baseQueues());
    const reference = referencePull();
    reference.productLayouts.pop();
    restMocks.fetchLayoutClimbs
      .mockResolvedValueOnce([catalogClimb({ climbConcat: SOURCE_CONCAT })])
      .mockResolvedValue([]);
    await runCatalogPass({ db, tokenProvider: async () => 'token', reference });
    expect(restMocks.fetchLayoutClimbs.mock.calls.map((call) => call[1])).toEqual(['27', '17']);
    expect(locationMocks.syncKilterLocations).not.toHaveBeenCalled();
  });

  it.each(['live', 'stored'])('stops before cleanup if %s layouts return no listed climbs', async (source) => {
    const { db } = createFakeDb(baseQueues());
    restMocks.fetchLayoutClimbs.mockResolvedValue([]);
    restMocks.fetchDeletedClimbUuids.mockResolvedValue(['removed']);
    await expect(
      runCatalogPass({
        db,
        tokenProvider: async () => 'token',
        reference: source === 'live' ? referencePull() : { ...referencePull(), productLayouts: [] },
      }),
    ).rejects.toThrow(/no listed climbs/);
    expect(locationMocks.syncKilterLocations).not.toHaveBeenCalled();
    expect(deletionMocks.reconcileDeletions).not.toHaveBeenCalled();
  });
});

void describe('reroute pass — a candidate that cannot be ingested', () => {
  it('declines a uuid that already lives on a third layout and keeps its original skip row', () => {
    restMocks.fetchLayoutClimbs.mockResolvedValue([catalogClimb()]);
    const { db, inserts } = createFakeDb(
      baseQueues({
        board_climbs: [
          [], // the source layout's own catalogue
          // …and the candidate, found on a layout that is neither source nor target.
          [{ uuid: 'MISTAGGED', layoutId: 99, fingerprint: null, isListed: true, userId: null, isDraft: false }],
          [], // fingerprint matches on the target layout
        ],
        board_climb_aliases: [[], []],
      }),
    );

    return runCatalog(db).then((summary) => {
      expect(summary.climbsRerouted).toBe(0);
      expect(summary.climbsUnmapped).toBe(1);
      expect(summary.skipsRecorded).toBe(1);
      // The skip row is the SOURCE layout's, exactly as if no reroute existed.
      const skipInsert = inserts.find((row) => row.table === 'board_climb_ingest_skips');
      expect(skipInsert?.values[0]).toMatchObject({
        climbUuid: 'MISTAGGED',
        reason: 'unplaceable_hole',
        layoutId: SOURCE_LAYOUT_ID,
      });
      // Nothing was written to the catalogue for it.
      expect(inserts.some((row) => row.table === 'board_climbs')).toBe(false);
    });
  });

  it('degrades to the backlog when the pass throws, without killing the rest of the cycle', () => {
    restMocks.fetchLayoutClimbs.mockResolvedValue([catalogClimb()]);
    const { db, inserts } = createFakeDb(
      baseQueues({
        board_climbs: [[], new Error('connection terminated')],
        board_climb_aliases: [[], []],
      }),
    );

    return runCatalog(db).then((summary) => {
      expect(summary.climbsRerouted).toBe(0);
      expect(summary.skipsRecorded).toBe(1);
      expect(inserts.find((row) => row.table === 'board_climb_ingest_skips')?.values[0]).toMatchObject({
        climbUuid: 'MISTAGGED',
        layoutId: SOURCE_LAYOUT_ID,
      });
      // The cycle carried on past the failed reroute.
      expect(locationMocks.syncKilterLocations).toHaveBeenCalledTimes(1);
    });
  });
});

void describe('a failed /delteduuids fetch', () => {
  it('disables both the identity re-list and deletion reconciliation', () => {
    restMocks.fetchDeletedClimbUuids.mockRejectedValue(new Error('502 from Kilter'));
    // A listed climb whose canonical we hold unlisted — the re-list candidate.
    restMocks.fetchLayoutClimbs.mockResolvedValue([catalogClimb({ climbUuid: 'climb-1', climbConcat: SOURCE_CONCAT })]);
    const { db, updates } = createFakeDb(
      baseQueues({
        board_climbs: [
          [
            {
              uuid: 'CLIMB-1',
              layoutId: SOURCE_LAYOUT_ID,
              fingerprint: 'fp',
              isListed: false,
              userId: null,
              isDraft: false,
            },
          ],
        ],
        board_climb_aliases: [[]],
      }),
    );

    return runCatalog(db).then((summary) => {
      // No re-list: without a deletion list we cannot tell a stale unlisting
      // from a climb Kilter deleted this very cycle.
      expect(summary.canonicalsRelisted).toBe(0);
      expect(updates.some((row) => row.table === 'board_climbs')).toBe(false);
      // Suppressed, not blocked-on-evidence.
      expect(summary.relistsBlockedByDeletionHistory).toBe(0);
      // And reconciliation never ran on a list we don't have.
      expect(deletionMocks.reconcileDeletions).not.toHaveBeenCalled();
    });
  });

  it('rethrows a rate limit instead of treating it as an ordinary unavailable list', () => {
    // A 429 with Retry-After is not an ordinary unavailable deletion list: it
    // must reach the runner so it can park the catalog slot and the donor,
    // rather than carrying on into every layout request during the hold.
    restMocks.fetchDeletedClimbUuids.mockRejectedValue(
      new KilterApiError('rate_limited', '/climbs/delteduuids rate limited', 429, 3_600_000),
    );
    const { db } = createFakeDb(baseQueues());

    return expect(runCatalog(db)).rejects.toMatchObject({ code: 'rate_limited', retryAfterMs: 3_600_000 });
  });
});

void describe('the Verified list', () => {
  it('applies the list before the layouts, so a run cut short still has it', () => {
    restMocks.fetchLayoutClimbs.mockResolvedValue([]);
    const { db } = createFakeDb(baseQueues());

    return runCatalog(db).then(() => {
      const [applied] = curatedMocks.applyCuratedBenchmarks.mock.invocationCallOrder;
      const [firstLayoutFetch] = restMocks.fetchLayoutClimbs.mock.invocationCallOrder;
      expect(applied).toBeLessThan(firstLayoutFetch as number);
    });
  });

  it('reports a failed pass and still finishes the run', () => {
    restMocks.fetchLayoutClimbs.mockResolvedValue([]);
    const failure = new Error('permission denied for table kilter_aurora_benchmarks');
    curatedMocks.applyCuratedBenchmarks.mockRejectedValueOnce(failure);
    const onStepError = vi.fn();
    const { db } = createFakeDb(baseQueues());

    return runCatalogPass({
      db,
      tokenProvider: () => Promise.resolve('access-token'),
      reference: referencePull(),
      layoutUuids: ['27'],
      onStepError,
    }).then((summary) => {
      expect(onStepError).toHaveBeenCalledWith(failure);
      expect(summary.curatedBenchmarks).toBeNull();
      expect(locationMocks.syncKilterLocations).toHaveBeenCalledTimes(1);
    });
  });

  it('skips the pass and finishes the run when the fetch fails', () => {
    restMocks.fetchCuratedClimbStats.mockRejectedValue(new Error('502 from Kilter'));
    const { db, updates } = createFakeDb(baseQueues());

    return runCatalog(db).then((summary) => {
      expect(summary.curatedBenchmarks).toBeNull();
      expect(updates.some((row) => row.table === 'board_climb_stats')).toBe(false);
      expect(locationMocks.syncKilterLocations).toHaveBeenCalledTimes(1);
    });
  });

  it('rethrows a rate limit so the runner can park the slot', () => {
    restMocks.fetchCuratedClimbStats.mockRejectedValue(
      new KilterApiError('rate_limited', '/api/climbs/curated rate limited', 429, 3_600_000),
    );
    const { db } = createFakeDb(baseQueues());

    return expect(runCatalog(db)).rejects.toMatchObject({ code: 'rate_limited', retryAfterMs: 3_600_000 });
  });

  it('refuses an empty list rather than clearing every mark', () => {
    restMocks.fetchCuratedClimbStats.mockResolvedValue([]);
    const { db, updates } = createFakeDb(baseQueues());

    return runCatalog(db).then((summary) => {
      expect(summary.curatedBenchmarks).toMatchObject({ listed: 0, refused: true, cleared: 0, marked: 0 });
      expect(updates.some((row) => row.table === 'board_climb_stats')).toBe(false);
    });
  });
});

it('stores a Grips draft privately without counting it as a healthy public catalog', async () => {
  const { db, inserts } = createFakeDb(baseQueues());
  restMocks.fetchLayoutClimbs
    .mockResolvedValueOnce([catalogClimb({ climbConcat: SOURCE_CONCAT, isDraft: true, isListed: false })])
    .mockResolvedValue([]);
  await expect(runCatalogPass({ db, tokenProvider: async () => 'token', reference: referencePull() })).rejects.toThrow(
    /no listed climbs/,
  );
  expect(inserts.find(({ table }) => table === 'board_climbs')?.values).toMatchObject([
    { uuid: 'MISTAGGED', isDraft: true, isListed: false, frames: 'p100r12' },
  ]);
  expect(inserts.some(({ table }) => table === 'board_climb_aliases')).toBe(false);
  expect(notificationMocks.createSetterSyncNotifications).not.toHaveBeenCalled();
  expect(deletionMocks.reconcileDeletions).not.toHaveBeenCalled();
});

it('refreshes an edited UUID from a later endpoint before folding new climbs', async () => {
  const reference = referencePull();
  reference.productLayouts.push({ ...reference.productLayouts[0], productLayoutUuid: '28' });
  const original = {
    uuid: 'old',
    userId: null,
    isBoardseshAuthored: false,
    isDraft: false,
    isListed: true,
    framesCount: 1,
    synced: true,
    fingerprint: fingerprintFromHolds([{ holdId: 100, holdState: 'STARTING', frameNumber: 0 }]),
  };
  const edited = {
    ...original,
    fingerprint: fingerprintFromHolds([{ holdId: 100, holdState: 'FOOT', frameNumber: 0 }]),
  };
  const { db, inserts } = createFakeDb(baseQueues({ board_climbs: [[original]], updatedClimbs: [[edited]] }));
  restMocks.fetchLayoutClimbs
    .mockResolvedValueOnce([catalogClimb({ climbUuid: 'new', climbConcat: SOURCE_CONCAT })])
    .mockResolvedValueOnce([catalogClimb({ climbUuid: 'old', climbConcat: 'h10p15' })]);
  await runCatalogPass({ db, reference, layoutUuids: ['27', '28'], tokenProvider: async () => 'token' });
  expect(inserts.find(({ table }) => table === 'board_climbs')?.values).toMatchObject([{ uuid: 'new' }]);
});

it('does not announce or append holds to a draft on a different layout', async () => {
  const queues = baseQueues();
  queues.board_climbs = [[{ uuid: 'Draft' }], []];
  const { db, inserts } = createFakeDb(queues);
  restMocks.fetchLayoutClimbs.mockResolvedValue([
    catalogClimb({
      climbUuid: 'DRAFT',
      climbConcat: SOURCE_CONCAT,
      createdAt: new Date().toISOString(),
    }),
  ]);
  await runCatalog(db);
  expect(
    inserts.some(({ table }) => ['board_climbs', 'board_climb_holds', 'board_climb_aliases'].includes(table)),
  ).toBe(false);
  expect(notificationMocks.createSetterSyncNotifications).not.toHaveBeenCalled();
});
