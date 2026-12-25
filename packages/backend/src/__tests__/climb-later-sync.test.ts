import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test';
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
  OWNER,
  PRIVATE_WALL,
  remove,
  resetClimbLaterFixtures,
  save,
  storedSaves,
  STRANGER,
  tick,
  WALL_CLIMB,
} from './climb-later-fixtures';

// Climb later (#6002) outside the list itself: the phones' pull, the offline
// write receipts and the climber's own data export.

const SAVED = '2026-03-03T10:00:00.120Z';
const AFTER = '2026-03-04T10:00:00.000Z';

beforeEach(resetClimbLaterFixtures);
afterAll(clearClimbLaterFixtures);

const pull = (cursor: SyncCursorInput | null = null, limit = 500, userId = OWNER) =>
  syncQueries.syncClimbLater(undefined, { cursor, limit }, ctxFor(userId)) as Promise<SyncResult>;
type PulledSave = Record<string, unknown> & { climb_uuid: string };
const pulled = (page: SyncResult) => page.documents as PulledSave[];

describe('syncClimbLater', () => {
  it('sends every save of the caller as stored: duplicates, sent and hidden climbs too', async () => {
    await save({ climbUuid: 'cl-a-old', angle: 25, isMirror: true, savedAt: SAVED });
    await save({ climbUuid: 'cl-b', savedAt: SAVED });
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-b', climbedAt: AFTER });
    await save({ climbUuid: 'cl-c' }, STRANGER);

    const documents = pulled(await pull());
    expect(documents.map((row) => row.climb_uuid)).toEqual(['cl-a-old', 'cl-b']);
    expect(documents[0]).toMatchObject({
      board_type: 'kilter',
      angle: 25,
      is_mirror: true,
      saved_at: SAVED,
      user_id: OWNER,
    });
    expect(documents[0]).toHaveProperty('updated_at');
  });

  it('pages a burst of saves that share a time, and sends a climb again when it is saved again', async () => {
    await db.execute(sql`
      INSERT INTO user_climb_later (user_id, board_type, climb_uuid, saved_at)
      SELECT ${OWNER}, 'kilter', 'cl-burst-' || n, now() FROM generate_series(1, 5) AS n
    `);
    const seen: string[] = [];
    let cursor: SyncCursorInput | null = null;
    for (let page = 0; page < 5; page += 1) {
      const result: SyncResult = await pull(cursor, 2);
      seen.push(...pulled(result).map((row) => row.climb_uuid));
      cursor = result.cursor;
      if (!result.hasMore) {
        break;
      }
    }
    expect(seen).toEqual([1, 2, 3, 4, 5].map((n) => `cl-burst-${n}`));

    await save({ climbUuid: 'cl-burst-2', angle: 30 });
    expect(pulled(await pull(cursor)).map((row) => row.climb_uuid)).toEqual(['cl-burst-2']);
  });

  it('tells only the caller’s phones about a remove', async () => {
    await save({ climbUuid: 'cl-a' });
    await remove({ climbUuid: 'cl-a' });
    const deletionsFor = async (userId: string) =>
      (await syncQueries.syncDeletions(undefined, { cursor: null, limit: 500 }, ctxFor(userId))).deletions
        .filter((deletion) => deletion.tableName === 'user_climb_later')
        .map((deletion) => deletion.recordId);
    expect(await deletionsFor(OWNER)).toEqual(['kilter:cl-a']);
    expect(await deletionsFor(STRANGER)).toEqual([]);
  });
});

describe('offline write receipts', () => {
  it('know both queued writes, and tell them and their climbs apart', () => {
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

  it('holds every save on the board, sent or not, and nobody else’s', async () => {
    await save({ climbUuid: 'cl-a-old', angle: 25, isMirror: true, savedAt: SAVED });
    await save({ climbUuid: 'cl-b', savedAt: AFTER });
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-b', climbedAt: '2026-03-05T10:00:00.000Z' });
    await save({ climbUuid: 'cl-t', boardType: 'tension', savedAt: SAVED });
    await save({ climbUuid: 'cl-c', savedAt: SAVED }, STRANGER);

    const archive = await buildUserDataArchive(db, OWNER, 'kilter', '2026-W10');
    expect(archive.climbLater).toEqual([
      expect.objectContaining({
        climbUuid: 'cl-a-old',
        canonicalClimbUuid: 'cl-a',
        climbName: 'Name of cl-a',
        angle: 25,
        isMirror: true,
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
    await save({ climbUuid: 'cl-a', savedAt: SAVED });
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
    await save({ climbUuid: 'cl-a', savedAt: SAVED });
    await save({ climbUuid: 'cl-b', savedAt: AFTER });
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
    await save({ climbUuid: WALL_CLIMB, boardType: 'spray', savedAt: SAVED });
    const named = await buildUserDataArchive(db, OWNER, 'spray', '2026-W10');
    expect(named.climbLater).toEqual([expect.objectContaining({ climbName: `Name of ${WALL_CLIMB}` })]);

    await db.execute(sql`UPDATE user_boards SET is_public = false WHERE uuid = ${PRIVATE_WALL}`);
    const hidden = await buildUserDataArchive(db, OWNER, 'spray', '2026-W10');
    expect(hidden.climbLater).toEqual([expect.objectContaining({ climbUuid: WALL_CLIMB, climbName: null })]);
  });
});
