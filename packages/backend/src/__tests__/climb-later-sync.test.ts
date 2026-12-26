import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { getTableColumns, sql } from 'drizzle-orm';
import type { DbInstance } from '@boardsesh/db/client';
import { WORKER_ROLE_DATA_GRANTS } from '@boardsesh/db/job-queue-schema';
import { userClimbLater } from '@boardsesh/db/schema';
import type { SyncCursorInput, SyncResult } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { schema } from '../graphql/index';
import { syncQueries } from '../graphql/resolvers/sync/queries';
import { OFFLINE_WRITE_OPERATIONS, offlineWriteBindingHash } from '../services/offline-write-delivery';
import { buildUserDataArchive } from '../services/user-data-export-archive';
import { OfflineWriteObservationSchema } from '../validation/schemas/offline-write-delivery';
import {
  clearClimbLaterFixtures,
  ctxFor,
  heart,
  listed,
  oldStoreSave,
  OWNER,
  PRIVATE_WALL,
  resetClimbLaterFixtures,
  save,
  seedClimb,
  storedSaves,
  STRANGER,
  tick,
  tombstones,
  unsave,
  WALL_CLIMB,
} from './climb-later-fixtures';

// Climb later (#6002) outside the list itself: the phones' pull, the offline
// write receipts and the climber's own data export.

const SAVED = '2026-03-03T10:00:00.120Z';
const AFTER = '2026-03-04T10:00:00.000Z';

beforeEach(resetClimbLaterFixtures);
afterAll(clearClimbLaterFixtures);

const pull = (cursor: SyncCursorInput | null = null, limit = 500, userId = OWNER) =>
  syncQueries.syncFavorites(undefined, { cursor, limit }, ctxFor(userId)) as Promise<SyncResult>;
type PulledSave = Record<string, unknown> & { climb_uuid: string };
const pulled = (page: SyncResult) => page.documents as PulledSave[];

describe('syncFavorites', () => {
  it('sends every favourite of the caller as stored: angles, duplicates, sent and hidden climbs too', async () => {
    await heart({ climbUuid: 'cl-a-old', angle: 25, at: SAVED });
    await heart({ climbUuid: 'cl-b', angle: 40, at: SAVED });
    await heart({ climbUuid: 'cl-b', angle: 0, at: SAVED });
    await heart({ climbUuid: WALL_CLIMB, boardType: 'spray', at: SAVED });
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-b', climbedAt: AFTER });
    await save({ climbUuid: 'cl-c' }, STRANGER);

    const favorite = (climbUuid: string, angle: number, boardName = 'kilter') => ({
      board_name: boardName,
      climb_uuid: climbUuid,
      angle,
      user_id: OWNER,
      created_at: '2026-03-03T10:00:00.12Z',
      updated_at: '2026-03-03T10:00:00.12Z',
    });
    // A shipped app reports a column it does not know, so only a duplicate has one more.
    expect(pulled(await pull())).toEqual([
      { ...favorite('cl-a-old', 25), canonical_climb_uuid: 'cl-a' },
      favorite('cl-b', 40),
      favorite('cl-b', 0),
      favorite(WALL_CLIMB, 0, 'spray'),
    ]);
  });

  it('tells only the caller’s phones about a remove', async () => {
    await save({ climbUuid: 'cl-a', angle: 40 });
    await unsave({ climbUuid: 'cl-a' });
    const deletionsFor = async (userId: string) =>
      (await syncQueries.syncDeletions(undefined, { cursor: null, limit: 500 }, ctxFor(userId))).deletions
        .filter((deletion) => deletion.tableName === 'user_favorites')
        .map((deletion) => deletion.recordId);
    expect(await deletionsFor(OWNER)).toEqual(['kilter:cl-a:40']);
    expect(await deletionsFor(STRANGER)).toEqual([]);
  });
});

it('syncClimbLater still answers the test builds that pull it, from the store nothing writes', async () => {
  await oldStoreSave({ climbUuid: 'cl-a-old', angle: 25, savedAt: SAVED });
  await save({ climbUuid: 'cl-b' });
  const page = (await syncQueries.syncClimbLater(undefined, { cursor: null, limit: 500 }, ctxFor(OWNER))) as SyncResult;
  expect(page.documents).toEqual([
    expect.objectContaining({ climb_uuid: 'cl-a-old', saved_at: SAVED, canonical_climb_uuid: 'cl-a' }),
  ]);
});

describe('the climb a pulled save stands for', () => {
  const linkDuplicate = (boardType: string, aliasUuid: string, canonicalUuid: string) =>
    db.execute(sql`
      INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES (${boardType}, ${aliasUuid}, ${canonicalUuid}, 'test')
    `);
  const standsFor = async (cursor: SyncCursorInput | null = null) =>
    Object.fromEntries(pulled(await pull(cursor)).map((row) => [row.climb_uuid, row.canonical_climb_uuid ?? null]));

  it('is named only when it is another climb, on the save’s own board', async () => {
    await heart({ climbUuid: 'cl-a', at: SAVED });
    await heart({ climbUuid: 'cl-a-old', at: SAVED });
    await heart({ climbUuid: 'cl-a-old', boardType: 'tension', at: SAVED });
    await heart({ climbUuid: 'cl-unknown', at: SAVED });

    const documents = pulled(await pull());
    expect(documents.map((row) => [row.board_name, row.climb_uuid, row.canonical_climb_uuid ?? null])).toEqual([
      // Its own alias, as every Kilter climb has.
      ['kilter', 'cl-a', null],
      ['kilter', 'cl-a-old', 'cl-a'],
      ['tension', 'cl-a-old', null],
      ['kilter', 'cl-unknown', null],
    ]);
  });

  it('is the end of a chain of duplicates, and nothing when the chain never ends', async () => {
    await seedClimb('cl-loop-1', 'moonboard', 2, 'moony');
    await seedClimb('cl-loop-2', 'moonboard', 2, 'moony');
    await linkDuplicate('moonboard', 'cl-loop-1', 'cl-loop-2');
    await linkDuplicate('moonboard', 'cl-loop-2', 'cl-loop-1');
    for (const climbUuid of ['cl-m-oldest', 'cl-m-old', 'cl-loop-1']) {
      await save({ climbUuid, boardType: 'moonboard' });
    }
    expect(await standsFor()).toEqual({ 'cl-m-oldest': 'cl-m', 'cl-m-old': 'cl-m', 'cl-loop-1': null });
    expect((await listed()).sort()).toEqual(['cl-loop-1', 'cl-m']);
  });

  it('comes with a full page of 500 in the one query that reads the page', async () => {
    await db.execute(sql`
      INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      SELECT 'moonboard', 'cl-page-' || n, CASE WHEN n % 3 = 0 THEN 'cl-m-old' ELSE 'cl-m' END, 'test'
      FROM generate_series(1, 501) AS n WHERE n % 3 < 2
    `);
    await db.execute(sql`
      INSERT INTO user_favorites (user_id, board_name, climb_uuid, angle)
      SELECT ${OWNER}, 'moonboard', 'cl-page-' || n, 40 FROM generate_series(1, 501) AS n
    `);
    const execute = vi.spyOn(db, 'execute');
    const select = vi.spyOn(db, 'select');
    const page = await pull();
    const statements = execute.mock.calls.length + select.mock.calls.length;
    execute.mockRestore();
    select.mockRestore();

    expect(statements).toBe(1);
    expect(page.hasMore).toBe(true);
    const documents = [...pulled(page), ...pulled(await pull(page.cursor))];
    expect(pulled(page)).toHaveLength(500);
    expect(documents).toHaveLength(501);
    for (const row of documents) {
      const position = Number(row.climb_uuid.slice('cl-page-'.length));
      expect(row.canonical_climb_uuid ?? null, row.climb_uuid).toBe(position % 3 < 2 ? 'cl-m' : null);
    }
  });

  it('waits for the row to be pulled again when the duplicate is linked later, and no climb is lost', async () => {
    await heart({ climbUuid: 'cl-b', angle: 25, at: SAVED });
    const firstPage = await pull();
    expect(pulled(firstPage)[0]).not.toHaveProperty('canonical_climb_uuid');

    await linkDuplicate('kilter', 'cl-b', 'cl-c');
    // The row did not change, so a phone that has it hears nothing. The list and
    // a phone that starts over both know.
    expect(await standsFor(firstPage.cursor)).toEqual({});
    expect(await listed()).toEqual(['cl-c']);
    expect(await standsFor()).toEqual({ 'cl-b': 'cl-c' });

    // Taken off as the climb the list shows, the tombstone names the row the phone holds.
    await unsave({ climbUuid: 'cl-c' });
    expect(await tombstones()).toEqual(['kilter:cl-b:25']);
  });
});

describe('offline write receipts', () => {
  it('know both writes a test build queued, and tell them and their climbs apart', () => {
    expect(OFFLINE_WRITE_OPERATIONS.addClimbLater).toEqual(['user_climb_later', 'create']);
    expect(OFFLINE_WRITE_OPERATIONS.removeClimbLater).toEqual(['user_climb_later', 'delete']);

    const target = { input: { boardType: 'kilter', climbUuid: 'cl-a', savedAt: SAVED } };
    const hash = offlineWriteBindingHash('addClimbLater', target);
    expect(offlineWriteBindingHash('addClimbLater', { input: { ...target.input, savedAt: AFTER } })).toBe(hash);
    expect(offlineWriteBindingHash('addClimbLater', { input: { ...target.input, climbUuid: 'cl-b' } })).not.toBe(hash);
    expect(offlineWriteBindingHash('addClimbLater', { input: { ...target.input, boardType: 'tension' } })).not.toBe(
      hash,
    );
    expect(offlineWriteBindingHash('removeClimbLater', target)).not.toBe(hash);
  });

  it.each([
    ['create', true],
    ['delete', true],
    ['update', false],
  ])('a phone’s report of a queued %s is accepted: %s', (operation, accepted) => {
    const release = {
      platform: 'ios',
      appVersion: null,
      runtimeVersion: null,
      updateId: null,
      isEmbedded: null,
      branch: null,
    };
    const parsed = OfflineWriteObservationSchema.safeParse({
      deliveryId: '50000000-0000-4000-8000-000000000001',
      tableName: 'user_climb_later',
      operation,
      queuedAt: SAVED,
      connectivityReason: 'device_offline',
      originRelease: release,
      state: 'pending',
      observedAt: AFTER,
      revision: 1,
      recovered: false,
    });
    expect(parsed.success).toBe(accepted);
  });

  it('are taken on the fields the schema serves', () => {
    const fields = schema.getMutationType()!.getFields();
    for (const operation of Object.keys(OFFLINE_WRITE_OPERATIONS)) {
      expect(fields[operation]?.resolve, operation).toBeTypeOf('function');
    }
  });
});

describe('the data export', () => {
  beforeAll(clearClimbLaterFixtures);

  it('holds every row of the old store on the board, sent or not, and nobody else’s', async () => {
    await oldStoreSave({ climbUuid: 'cl-a-old', angle: 25, savedAt: SAVED });
    await oldStoreSave({ climbUuid: 'cl-b', savedAt: AFTER });
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-b', climbedAt: '2026-03-05T10:00:00.000Z' });
    await oldStoreSave({ climbUuid: 'cl-t', boardType: 'tension', savedAt: SAVED });
    await oldStoreSave({ climbUuid: 'cl-c', savedAt: SAVED, userId: STRANGER });

    const archive = await buildUserDataArchive(db, OWNER, 'kilter', '2026-W10');
    expect(archive.climbLater).toEqual([
      expect.objectContaining({
        climbUuid: 'cl-a-old',
        canonicalClimbUuid: 'cl-a',
        climbName: 'Name of cl-a',
        angle: 25,
        isMirror: false,
        savedAt: SAVED,
      }),
      expect.objectContaining({ climbUuid: 'cl-b', canonicalClimbUuid: null, angle: null, savedAt: AFTER }),
    ]);
  });

  it('is built by a worker login that may read every column of a save, and only read', () => {
    const grants = WORKER_ROLE_DATA_GRANTS['maintenance-delivery'].filter(
      (grant) => grant.table === 'user_climb_later',
    );
    const columns = Object.values(getTableColumns(userClimbLater)).map((column) => column.name);
    expect(grants).toHaveLength(1);
    expect(grants[0]?.privileges).toEqual(['SELECT']);
    expect([...(grants[0]?.columns ?? [])].sort()).toEqual(columns.sort());
  });

  /** Runs in a transaction that is always rolled back, so the change never outlives the test. */
  const rolledBack = async (change: (database: DbInstance) => Promise<void>) => {
    const undo = new Error('undo');
    await expect(
      db.transaction(async (tx) => {
        await change(tx as unknown as DbInstance);
        throw undo;
      }),
    ).rejects.toBe(undo);
  };

  it('is still made before the migration has created the table, without the saves', async () => {
    await oldStoreSave({ climbUuid: 'cl-a', savedAt: SAVED });
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-b', climbedAt: AFTER });
    await rolledBack(async (database) => {
      await database.execute(sql`ALTER TABLE user_climb_later RENAME TO user_climb_later_elsewhere`);
      const archive = await buildUserDataArchive(database, OWNER, 'kilter', '2026-W10');
      expect(archive.ticks).toHaveLength(1);
      expect(archive).not.toHaveProperty('climbLater');
    });
    expect(await storedSaves()).toHaveLength(1);
    expect(await buildUserDataArchive(db, OWNER, 'kilter', '2026-W10')).toHaveProperty('climbLater');
  });

  it('fails out loud when its login may not read the saves', async () => {
    await rolledBack(async (database) => {
      await database.execute(sql`CREATE ROLE climb_later_no_saves`);
      await database.execute(sql`GRANT SELECT ON ALL TABLES IN SCHEMA public TO climb_later_no_saves`);
      await database.execute(sql`REVOKE SELECT ON user_climb_later FROM climb_later_no_saves`);
      await database.execute(sql`SET LOCAL ROLE climb_later_no_saves`);
      await expect(buildUserDataArchive(database, OWNER, 'kilter', '2026-W10')).rejects.toMatchObject({
        cause: { code: '42501' },
      });
    });
  });

  it('names the climber’s own draft, and not somebody else’s', async () => {
    await oldStoreSave({ climbUuid: 'cl-a', savedAt: SAVED });
    await oldStoreSave({ climbUuid: 'cl-b', savedAt: AFTER });
    await db.execute(sql`UPDATE board_climbs SET is_draft = true, user_id = ${OWNER} WHERE uuid = 'cl-a'`);
    await db.execute(sql`UPDATE board_climbs SET is_draft = true, user_id = ${STRANGER} WHERE uuid = 'cl-b'`);

    const archive = await buildUserDataArchive(db, OWNER, 'kilter', '2026-W10');
    expect(archive.climbLater).toEqual([
      expect.objectContaining({ climbUuid: 'cl-a', climbName: 'Name of cl-a' }),
      expect.objectContaining({ climbUuid: 'cl-b', climbName: null }),
    ]);
  });

  it('keeps a save on a wall the climber can no longer see, without the climb’s name', async () => {
    await db.execute(sql`UPDATE user_boards SET is_public = true WHERE uuid = ${PRIVATE_WALL}`);
    await oldStoreSave({ climbUuid: WALL_CLIMB, boardType: 'spray', savedAt: SAVED });
    const named = await buildUserDataArchive(db, OWNER, 'spray', '2026-W10');
    expect(named.climbLater).toEqual([expect.objectContaining({ climbName: `Name of ${WALL_CLIMB}` })]);

    await db.execute(sql`UPDATE user_boards SET is_public = false WHERE uuid = ${PRIVATE_WALL}`);
    const hidden = await buildUserDataArchive(db, OWNER, 'spray', '2026-W10');
    expect(hidden.climbLater).toEqual([expect.objectContaining({ climbUuid: WALL_CLIMB, climbName: null })]);
  });
});
