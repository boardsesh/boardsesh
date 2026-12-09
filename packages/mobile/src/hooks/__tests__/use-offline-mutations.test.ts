// Exercises the offline write primitives + follow hooks end-to-end against the
// REAL v1 DDL (via node:sqlite) so a column rename in schema.ts that breaks an
// INSERT/DELETE fails here.
//
// Runs in the default node environment (node:sqlite is node-only and can't be
// bundled for jsdom). The tick/favorite primitives are plain async functions (no
// React surface); the follow hooks' only React surface is useCallback (returns
// the callback unchanged) and useQueryClient (returns a query client), both
// mocked so the hook factory can be invoked outside a render tree.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';

// useCallback → identity; useQueryClient → stub. Only the follow hooks use them.
const invalidateQueries = vi.fn();
// The adapter reads the persisted download-trigger attribution (issue #4316),
// which pulls the settings store — and its native MMKV entry breaks the test
// bundler's scan. Same in-memory stand-in as remove-offline-board.test.ts.
const mockSettingsStorage = new Map<string, string>();
vi.mock('react-native-mmkv', () => {
  const createMockInstance = () => ({
    getString: (key: string) => mockSettingsStorage.get(key),
    set: (key: string, value: string) => void mockSettingsStorage.set(key, value),
    remove: (key: string) => void mockSettingsStorage.delete(key),
    clearAll: () => mockSettingsStorage.clear(),
  });
  return { createMMKV: vi.fn(() => createMockInstance()) };
});

vi.mock('react', () => ({
  useCallback: <T>(callback: T) => callback,
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries }) as unknown as QueryClient,
  onlineManager: { isOnline: () => true },
}));

// The drain now routes through the mobile adapter, which binds AppState/NetInfo
// at module load — stub both so this suite keeps running in the node env.
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: () => () => {} },
}));
// Secure-store I/O belongs to the adapter's own tests, not these SQLite write checks.
vi.mock('../../lib/auth-store', () => ({
  getAuthToken: async () => null,
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));

// The reporter itself is unit-tested in offline/__tests__/outbox-telemetry.test.ts;
// here we prove the write primitives feed it the right enqueue outcome.
const reportEnqueueSuppressedMock = vi.hoisted(() => vi.fn());
const reportEnqueueRevivedMock = vi.hoisted(() => vi.fn());
vi.mock('../../offline/outbox-telemetry', () => ({
  reportEnqueueSuppressed: reportEnqueueSuppressedMock,
  reportEnqueueRevived: reportEnqueueRevivedMock,
}));

// The retry ladder emits one analytics event per contended write; the event's
// own shape is covered in offline/__tests__/local-write-telemetry.test.ts.
vi.mock('../../lib/analytics', () => ({ track: vi.fn() }));

// The live outbox gauge (issue #4862). Stubbed here for two reasons: the real
// module pulls React + AppState into this node-env suite, and the assertion that
// matters is only that every committed write announces itself — the store's own
// read policy is covered in offline/__tests__/outbox-store.test.ts.
const notifyOutboxChangedMock = vi.hoisted(() => vi.fn());
vi.mock('../../offline/outbox-store', () => ({ notifyOutboxChanged: notifyOutboxChangedMock }));

import {
  writeTickLocal,
  addFavoriteLocal,
  removeFavoriteLocal,
  enqueueTickOutboxOnly,
  favoriteAddKey,
  favoriteRemoveKey,
  useOfflineFollowUser,
  useOfflineUnfollowUser,
  writeAuthorFollowLocal,
  writePlaylistSaveLocal,
  type SaveTickInput,
} from '../use-offline-mutations';
import {
  getDeadLetterCount,
  processMutation,
  runMigrations,
  stampLocalUserId,
  type GraphQLFetch,
  type PendingMutation,
} from '@boardsesh/offline-sync';
import { readAuthorSnapshot, saveAuthorSnapshot } from '../../db/queries/followed-authors-local';
import { searchClimbsLocal } from '../../db/queries/search-climbs-local';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import { createTestDatabase, __resetDrainerStateForTests, type TestSqliteDb } from '@boardsesh/offline-sync/testing';

type Row = Record<string, unknown>;

// Never-resolving fetch: the follow hooks' post-write drain parks at the first
// network call and never mutates the queue, keeping pending-row assertions stable.
const parkedGraphqlFetch = (() => new Promise<never>(() => {})) as unknown as GraphQLFetch;

// A full SaveTickInput as the UI builds it (carries climbedAt + sessionId).
function makeTickInput(overrides: Partial<SaveTickInput> = {}): SaveTickInput {
  return {
    boardType: 'kilter',
    climbUuid: 'climb-1',
    angle: 40,
    isMirror: true,
    status: 'send',
    attemptCount: 2,
    quality: 3,
    difficulty: 20,
    isBenchmark: false,
    comment: 'nice',
    climbedAt: '2024-05-30T10:00:00.000Z',
    ...overrides,
  };
}

// node:sqlite serializes, so genuine SQLITE_BUSY is unreachable in this suite.
// Wrapping the handle so the first N transactions throw the real driver message
// is what lets the ladder's behaviour be asserted against the REAL DDL: the
// recovering attempt still runs the actual SQL.
function withFailingTransactions(base: TestSqliteDb, failures: number, message: string): TestSqliteDb {
  let remaining = failures;
  return new Proxy(base, {
    get(target, property) {
      if (property === 'withExclusiveTransactionAsync') {
        return async (task: (txn: unknown) => Promise<void>) => {
          if (remaining > 0) {
            remaining -= 1;
            throw new Error(message);
          }
          return target.withExclusiveTransactionAsync(task as never);
        };
      }
      const value = Reflect.get(target, property) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

const LOCK_MESSAGE = 'Error code 5: database is locked';
const DISK_MESSAGE = 'database or disk is full';

let db: TestSqliteDb;

beforeEach(async () => {
  invalidateQueries.mockClear();
  reportEnqueueSuppressedMock.mockClear();
  notifyOutboxChangedMock.mockClear();
  reportEnqueueRevivedMock.mockClear();
  __resetDrainerStateForTests();
  db = createTestDatabase();
  await runMigrations(db);
});

afterEach(() => {
  __resetDrainerStateForTests();
});

describe('writeAuthorFollowLocal', () => {
  it.each(['setter', 'user'] as const)(
    'keeps the final %s follow after follow/unfollow/follow offline',
    async (kind) => {
      await stampLocalUserId(db, 'viewer');
      await saveAuthorSnapshot(db, 'viewer', { authors: { setterUsernames: [], users: [] }, incompleteUserIds: [] });
      await writeAuthorFollowLocal(db, 'viewer', kind, 'target', true);
      await writeAuthorFollowLocal(db, 'viewer', kind, 'target', false);
      await writeAuthorFollowLocal(db, 'viewer', kind, 'target', true);
      const table = kind === 'setter' ? 'setter_follows' : 'user_follows';
      expect(await db.getAllAsync<Row>(`SELECT follower_id FROM ${table}`)).toEqual([{ follower_id: 'viewer' }]);
      const pending = await db.getAllAsync<Row>('SELECT table_name, operation FROM pending_mutations');
      expect(pending).toEqual([{ table_name: table, operation: 'create' }]);
      const snapshot = await readAuthorSnapshot(db, 'viewer');
      if (kind === 'setter') {
        expect(snapshot?.authors.setterUsernames).toEqual(['target']);
      } else {
        expect(snapshot?.authors.users[0].userId).toBe('target');
      }
    },
  );
  it('queues a corrective unfollow and updates the local snapshot', async () => {
    await stampLocalUserId(db, 'viewer');
    await writeAuthorFollowLocal(db, 'viewer', 'setter', 'target', true);
    await writeAuthorFollowLocal(db, 'viewer', 'setter', 'target', false);
    expect(await db.getAllAsync<Row>('SELECT * FROM setter_follows')).toEqual([]);
    expect(await db.getAllAsync<Row>('SELECT operation FROM pending_mutations')).toEqual([{ operation: 'delete' }]);
    expect((await readAuthorSnapshot(db, 'viewer'))?.authors.setterUsernames).toEqual([]);
  });
  it('removes a linked user locally with the queued setter unfollow', async () => {
    await stampLocalUserId(db, 'viewer');
    await db.runAsync(
      "INSERT INTO user_follows (following_id, follower_id, created_at, updated_at) VALUES ('friend', 'viewer', '2026-09-01', '2026-09-01')",
    );
    await saveAuthorSnapshot(db, 'viewer', {
      authors: {
        setterUsernames: ['linked'],
        users: [{ userId: 'friend', boardAccounts: [{ boardType: 'kilter', username: 'linked' }] }],
      },
      incompleteUserIds: [],
    });
    expect(await writeAuthorFollowLocal(db, 'viewer', 'setter', 'linked', false)).toEqual(['friend']);
    expect(await db.getAllAsync<Row>('SELECT * FROM user_follows')).toEqual([]);
    expect((await readAuthorSnapshot(db, 'viewer'))?.authors).toEqual({ setterUsernames: [], users: [] });
    expect(await db.getAllAsync<Row>('SELECT table_name, operation FROM pending_mutations')).toEqual([
      { table_name: 'setter_follows', operation: 'delete' },
    ]);
  });
  it('does not write follows or outbox rows under another account', async () => {
    await stampLocalUserId(db, 'someone-else');
    await expect(writeAuthorFollowLocal(db, 'viewer', 'setter', 'target', true)).rejects.toThrow('another account');
    expect(await db.getAllAsync<Row>('SELECT * FROM setter_follows')).toEqual([]);
    expect(await db.getAllAsync<Row>('SELECT * FROM pending_mutations')).toEqual([]);
  });
});

describe('writePlaylistSaveLocal (#8387)', () => {
  it('queues a Save, and an unsave replaces it with one that runs unsavePlaylist', async () => {
    await stampLocalUserId(db, 'viewer');
    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', true);
    expect(
      await db.getAllAsync<Row>('SELECT table_name, operation, payload, idempotency_key FROM pending_mutations'),
    ).toEqual([
      {
        table_name: 'user_playlist_pins',
        operation: 'create',
        payload: JSON.stringify({ playlistUuid: 'playlist-1', via: 'save' }),
        idempotency_key: 'add:user_playlist_pins:playlist-1',
      },
    ]);
    expect(notifyOutboxChangedMock).toHaveBeenCalled();

    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', false);
    const pending = await db.getAllAsync<PendingMutation>('SELECT * FROM pending_mutations');
    expect(pending.map((row) => [row.operation, row.idempotency_key])).toEqual([
      ['delete', 'del:user_playlist_pins:playlist-1'],
    ]);

    // The drainer sends unsavePlaylist for it: pin and an older app's follow both go.
    const graphqlFetch = vi.fn().mockResolvedValue({});
    await processMutation(pending[0], graphqlFetch as unknown as GraphQLFetch);
    expect(graphqlFetch.mock.calls[0][0]).toContain('mutation UnsavePlaylist');
    expect(graphqlFetch.mock.calls[0][1]).toEqual({ input: { playlistUuid: 'playlist-1' } });
  });

  it('keeps the last of save → unsave → save as the one queued write', async () => {
    await stampLocalUserId(db, 'viewer');
    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', true);
    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', false);
    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', true);
    expect(await db.getAllAsync<Row>('SELECT operation FROM pending_mutations')).toEqual([{ operation: 'create' }]);
  });

  it('queues nothing under another account', async () => {
    await stampLocalUserId(db, 'someone-else');
    await expect(writePlaylistSaveLocal(db, 'viewer', 'playlist-1', true)).rejects.toThrow('another account');
    expect(await db.getAllAsync<Row>('SELECT * FROM pending_mutations')).toEqual([]);
  });
});

describe('writeTickLocal', () => {
  it('inserts a tick row matching the DDL columns and enqueues the FULL input', async () => {
    const input = makeTickInput({ sessionId: 'session-7' });

    await writeTickLocal(db, input, 'tick-uuid-1');

    const tick = await db.getFirstAsync<Row>('SELECT * FROM boardsesh_ticks WHERE uuid = ?', ['tick-uuid-1']);
    expect(tick).not.toBeNull();
    expect(tick?.board_type).toBe('kilter');
    expect(tick?.is_mirror).toBe(1);
    expect(tick?.is_benchmark).toBe(0);
    // climbedAt + sessionId now persist locally (the gap that dead-lettered before).
    expect(tick?.climbed_at).toBe('2024-05-30T10:00:00.000Z');
    expect(tick?.session_id).toBe('session-7');

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-uuid-1',
    ]);
    expect(queued).toHaveLength(1);
    expect(queued[0].table_name).toBe('boardsesh_ticks');
    expect(queued[0].operation).toBe('create');

    // The enqueued payload carries climbedAt (verbatim full input) — the backend
    // SaveTickInput contract is now satisfied.
    const payload = JSON.parse(queued[0].payload as string) as Record<string, unknown>;
    expect(payload.climbedAt).toBe('2024-05-30T10:00:00.000Z');
    expect(payload.sessionId).toBe('session-7');

    // Exactly once per committed write — the connectivity banner's "N changes
    // waiting" count is driven off this, and a write that queues silently would
    // leave the climber's send uncounted until the next drain tick.
    expect(notifyOutboxChangedMock).toHaveBeenCalledTimes(1);
  });

  // The local row is stamped with the phone's copy of the climb's version, so
  // the local sent marks (which compare it with the climb's holds version)
  // count the send before the pull. The queued payload never carries a version:
  // the server picks it.
  it("stamps the local row with the phone's climb version and queues no version", async () => {
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed, is_draft, revision_number, holds_revision_number)
       VALUES ('climb-1', 'kilter', 1, 'Edited', 'p1r12', 1, 0, 3, 2)`,
    );
    await writeTickLocal(db, makeTickInput(), 'tick-rev-1');

    const tick = await db.getFirstAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-rev-1',
    ]);
    expect(tick?.climb_revision).toBe(3);

    const queued = await db.getFirstAsync<Row>('SELECT payload FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-rev-1',
    ]);
    expect('climbRevision' in (JSON.parse(queued?.payload as string) as Record<string, unknown>)).toBe(false);
  });

  it("does not take another board's climb version", async () => {
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed, is_draft, revision_number, holds_revision_number)
       VALUES ('climb-1', 'tension', 1, 'Other board', 'p1r12', 1, 0, 5, 5)`,
    );
    await writeTickLocal(db, makeTickInput(), 'tick-rev-other');

    const tick = await db.getFirstAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-rev-other',
    ]);
    expect(tick?.climb_revision).toBeNull();
  });

  // Why the stamp exists: local search counts a send only when its version is
  // at or past the climb's holds version, and a NULL reads as 1.
  it('a tick written on a climb whose holds moved reads back as sent in local search', async () => {
    await stampLocalUserId(db, 'viewer');
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, frames_count, is_listed, is_draft,
         compatible_size_ids, revision_number, holds_revision_number, created_at, updated_at)
       VALUES ('climb-1', 'kilter', 1, 'Edited', 'p1r12', 1, 1, 0, '[5]', 3, 3,
         '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
    );
    await writeTickLocal(db, makeTickInput({ isMirror: false }), 'tick-sent');

    const { climbs } = await searchClimbsLocal(db, {
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 5,
      setIds: '',
      angle: 40,
      page: 0,
      pageSize: 20,
      sortBy: 'ascents',
      sortOrder: 'desc',
    } as ClimbSearchInput);
    expect(climbs.find((climb) => climb.uuid === 'climb-1')?.userAscents).toBe(1);
  });

  it('leaves the local version NULL when the phone row has no version yet', async () => {
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed, is_draft, revision_number, holds_revision_number)
       VALUES ('climb-1', 'kilter', 1, 'Pre-v11 row', 'p1r12', 1, 0, NULL, NULL)`,
    );
    await writeTickLocal(db, makeTickInput(), 'tick-rev-null');

    const tick = await db.getFirstAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-rev-null',
    ]);
    expect(tick?.climb_revision).toBeNull();
  });

  it('does not re-stamp a tick on a retried write', async () => {
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed, is_draft, revision_number, holds_revision_number)
       VALUES ('climb-1', 'kilter', 1, 'Edited', 'p1r12', 1, 0, 3, 3)`,
    );
    await writeTickLocal(db, makeTickInput(), 'tick-retried');
    await db.runAsync("UPDATE board_climbs SET revision_number = 5, holds_revision_number = 5 WHERE uuid = 'climb-1'");
    await writeTickLocal(db, makeTickInput(), 'tick-retried');

    const ticks = await db.getAllAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-retried',
    ]);
    expect(ticks).toEqual([{ climb_revision: 3 }]);
  });

  it('leaves the local version NULL when the phone holds no copy of the climb', async () => {
    await writeTickLocal(db, makeTickInput(), 'tick-rev-2');

    const tick = await db.getFirstAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-rev-2',
    ]);
    expect(tick?.climb_revision).toBeNull();
  });

  it('persists a null session_id when the input omits sessionId', async () => {
    await writeTickLocal(db, makeTickInput(), 'tick-uuid-2');

    const tick = await db.getFirstAsync<Row>('SELECT session_id FROM boardsesh_ticks WHERE uuid = ?', ['tick-uuid-2']);
    expect(tick?.session_id).toBeNull();
  });

  // Issue #4315. The transaction is atomic, so losing the lock used to roll back
  // the tick row AND the outbox row — the send vanished. One retry is what makes
  // an ordinary contended save land.
  it('recovers a lock-contended write on the retry and lands exactly one tick and one queue row', async () => {
    await writeTickLocal(withFailingTransactions(db, 1, LOCK_MESSAGE), makeTickInput(), 'tick-retry-1');

    const ticks = await db.getAllAsync<Row>('SELECT * FROM boardsesh_ticks WHERE uuid = ?', ['tick-retry-1']);
    expect(ticks).toHaveLength(1);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-retry-1',
    ]);
    expect(queued).toHaveLength(1);
  });

  // A SQLITE_BUSY can surface at COMMIT, so a retry can follow an attempt that
  // actually landed. The tick INSERT is OR IGNORE precisely so that re-run is a
  // no-op rather than a UNIQUE violation.
  it('is idempotent when the same uuid is written twice (commit-then-throw safety)', async () => {
    const input = makeTickInput();
    await writeTickLocal(db, input, 'tick-twice');
    await writeTickLocal(db, input, 'tick-twice');

    const ticks = await db.getAllAsync<Row>('SELECT * FROM boardsesh_ticks WHERE uuid = ?', ['tick-twice']);
    expect(ticks).toHaveLength(1);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-twice',
    ]);
    expect(queued).toHaveLength(1);
  });

  it('rethrows a non-lock error without a second attempt', async () => {
    const flaky = withFailingTransactions(db, 1, DISK_MESSAGE);

    await expect(writeTickLocal(flaky, makeTickInput(), 'tick-disk')).rejects.toThrow(DISK_MESSAGE);

    const ticks = await db.getAllAsync<Row>('SELECT * FROM boardsesh_ticks');
    expect(ticks).toHaveLength(0);
    // Nothing was queued, so nothing may claim it was: the connectivity banner
    // would show "1 change waiting" over an outbox that never got the row.
    expect(notifyOutboxChangedMock).not.toHaveBeenCalled();
  });

  // The adapter stamps input.uuid before the first write so the queued replay and
  // any network fall-through name the same server row. If the payload ever lost
  // it, the fall-through would log a second send.
  it('carries a caller-stamped input.uuid into the enqueued payload, matching the key', async () => {
    const input = makeTickInput({ uuid: 'tick-stamped' });

    await writeTickLocal(db, input, 'tick-stamped');

    const queued = await db.getFirstAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-stamped',
    ]);
    const payload = JSON.parse(queued?.payload as string) as Record<string, unknown>;
    expect(payload.uuid).toBe('tick-stamped');
    expect(payload.uuid).toBe(queued?.idempotency_key);
  });
});

// Issue #4315. The tick can survive on its outbox row alone: the drainer replays
// a queued mutation from its payload, so the local boardsesh_ticks row only ever
// served LOCAL reads (the "waiting to sync" badge, the offline logbook).
describe('enqueueTickOutboxOnly', () => {
  it('writes the queue row and NO tick row, with the payload the full write would have queued', async () => {
    const input = makeTickInput({ uuid: 'degraded-1', sessionId: 'session-7' });

    await enqueueTickOutboxOnly(db, input, 'degraded-1', 5000);

    const ticks = await db.getAllAsync<Row>('SELECT * FROM boardsesh_ticks');
    expect(ticks).toHaveLength(0);

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].table_name).toBe('boardsesh_ticks');
    expect(queued[0].operation).toBe('create');
    expect(queued[0].idempotency_key).toBe('degraded-1');
    expect(JSON.parse(queued[0].payload as string)).toEqual(input);
  });

  it('is a no-throw no-op when the key is already queued', async () => {
    const input = makeTickInput({ uuid: 'degraded-2' });
    await enqueueTickOutboxOnly(db, input, 'degraded-2', 5000);

    await expect(enqueueTickOutboxOnly(db, input, 'degraded-2', 5000)).resolves.toBeUndefined();

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
  });

  it('retries once on a lock error', async () => {
    const flaky = withFailingTransactions(db, 1, LOCK_MESSAGE);

    await enqueueTickOutboxOnly(flaky, makeTickInput({ uuid: 'degraded-3' }), 'degraded-3', 5000);

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
  });
});

// The ladder is a class fix, not a tick fix: favorites and follows lost writes
// the same way and reported nothing at all. They keep today's reject-and-revert
// behaviour on a hard failure — only the retry (and the new event) are new.
describe('retry ladder across every local write', () => {
  const favorite = { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 };

  it('addFavoriteLocal recovers and lands the same state as an uncontended run', async () => {
    await addFavoriteLocal(withFailingTransactions(db, 1, LOCK_MESSAGE), favorite);

    const rows = await db.getAllAsync<Row>('SELECT * FROM user_favorites');
    expect(rows).toHaveLength(1);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe(favoriteAddKey(favorite));
  });

  it('removeFavoriteLocal recovers', async () => {
    await db.runAsync(
      "INSERT INTO user_favorites (board_name, climb_uuid, angle, created_at, updated_at) VALUES ('kilter', 'climb-9', 40, 'now', 'now')",
    );

    await removeFavoriteLocal(withFailingTransactions(db, 1, LOCK_MESSAGE), favorite);

    expect(await db.getAllAsync<Row>('SELECT * FROM user_favorites')).toHaveLength(0);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe(favoriteRemoveKey(favorite));
  });

  it('the follow hooks recover', async () => {
    const followUser = useOfflineFollowUser(withFailingTransactions(db, 1, LOCK_MESSAGE), parkedGraphqlFetch);

    await followUser('user-42');

    expect(await db.getAllAsync<Row>('SELECT * FROM user_follows')).toHaveLength(1);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('add:user_follows:user-42');
  });

  it('the unfollow hook recovers', async () => {
    await db.runAsync(
      "INSERT INTO user_follows (following_id, created_at, updated_at) VALUES ('user-42', 'now', 'now')",
    );
    const unfollowUser = useOfflineUnfollowUser(withFailingTransactions(db, 1, LOCK_MESSAGE), parkedGraphqlFetch);

    await unfollowUser('user-42');

    expect(await db.getAllAsync<Row>('SELECT * FROM user_follows')).toHaveLength(0);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('del:user_follows:user-42');
  });

  it('rethrows a non-lock favorite failure untouched (favorites are NOT degraded)', async () => {
    await expect(addFavoriteLocal(withFailingTransactions(db, 1, DISK_MESSAGE), favorite)).rejects.toThrow(
      DISK_MESSAGE,
    );
    expect(await db.getAllAsync<Row>('SELECT * FROM user_favorites')).toHaveLength(0);
  });

  // A retried write re-runs `enqueue`, which can now see a row a previous attempt
  // committed. That is only safe because reportEnqueueSuppressed early-returns
  // unless the existing row is a dead letter — pinned here rather than left as an
  // accident of the reporter's filter.
  it('never reports a suppressed enqueue just because the write was retried', async () => {
    await addFavoriteLocal(withFailingTransactions(db, 1, LOCK_MESSAGE), favorite);

    expect(reportEnqueueSuppressedMock).not.toHaveBeenCalled();
    expect(reportEnqueueRevivedMock).not.toHaveBeenCalled();
  });
});

describe('addFavoriteLocal', () => {
  it('inserts (board_name, climb_uuid, angle, ...) without a synthetic id and a deterministic key', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const favorite = await db.getFirstAsync<Row>(
      'SELECT * FROM user_favorites WHERE board_name = ? AND climb_uuid = ? AND angle = ?',
      ['kilter', 'climb-9', 40],
    );
    expect(favorite).not.toBeNull();
    expect(favorite?.user_id).toBeNull();

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('add:user_favorites:kilter:climb-9:40');
  });

  it('announces the queued write so the banner count can move', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    expect(notifyOutboxChangedMock).toHaveBeenCalledTimes(1);
  });

  it('dedupes a double-tap add into a single queue row', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE operation = ?', ['create']);
    expect(queued).toHaveLength(1);
  });
});

describe('removeFavoriteLocal', () => {
  it('deletes by natural key and enqueues a deterministic delete key', async () => {
    await db.runAsync(
      "INSERT INTO user_favorites (board_name, climb_uuid, angle, created_at, updated_at) VALUES ('kilter', 'climb-9', 40, 'now', 'now')",
    );

    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const remaining = await db.getAllAsync<Row>('SELECT * FROM user_favorites');
    expect(remaining).toHaveLength(0);

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('del:user_favorites:kilter:climb-9:40');
  });

  it('dedupes repeat delete taps into a single queue row (reviewer I4)', async () => {
    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE operation = ?', ['delete']);
    expect(queued).toHaveLength(1);
  });
});

describe('favorite queue coalescing', () => {
  it('add -> remove cancels the pending add but still enqueues the remove (in-flight-add race guard)', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    // The drainer doesn't mark rows in-flight, so the cancel can hit a row whose
    // mutation was already sent. The remove is enqueued unconditionally — the
    // server treats removing a nonexistent favorite as an idempotent no-op, so
    // this is free when the cancel was real and corrective when it raced.
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].operation).toBe('delete');
    expect(queued[0].idempotency_key).toBe('del:user_favorites:kilter:climb-9:40');
  });

  it('collapses add -> remove -> add into one final add mutation', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].operation).toBe('create');
    expect(queued[0].idempotency_key).toBe('add:user_favorites:kilter:climb-9:40');
  });
});

// A heart belongs to the climb, not the angle (#6077 review): the server's
// remove clears every angle, and Collection → Liked ignores angle.
describe('favorite removal across angles', () => {
  const at40 = { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 };
  const at25 = { ...at40, angle: 25 };

  it('removing at 25° deletes the heart given at 40°', async () => {
    await addFavoriteLocal(db, at40);
    await removeFavoriteLocal(db, at25);

    expect(await db.getAllAsync<Row>('SELECT * FROM user_favorites')).toEqual([]);
  });

  it('keeps hearts on other climbs and other boards', async () => {
    await addFavoriteLocal(db, at40);
    await addFavoriteLocal(db, { ...at40, climbUuid: 'climb-10' });
    await addFavoriteLocal(db, { ...at40, boardName: 'tension' });
    await removeFavoriteLocal(db, at25);

    const rows = await db.getAllAsync<Row>(
      'SELECT board_name, climb_uuid FROM user_favorites ORDER BY board_name, climb_uuid',
    );
    expect(rows).toEqual([
      { board_name: 'kilter', climb_uuid: 'climb-10' },
      { board_name: 'tension', climb_uuid: 'climb-9' },
    ]);
  });

  it('drops the climb from a local Collection → Liked search after a remove at another angle', async () => {
    const { searchClimbsLocal } = await import('../../db/queries/search-climbs-local');
    await stampLocalUserId(db, 'me');
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, is_listed, is_draft, frames_count, compatible_size_ids, required_set_ids)
       VALUES ('climb-9', 'kilter', 1, 'Climb 9', 1, 0, 1, '[5]', '[]')`,
    );
    const liked = {
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 5,
      setIds: '',
      angle: 25,
      onlyFavorited: true,
    };

    await addFavoriteLocal(db, at40);
    expect((await searchClimbsLocal(db, liked)).climbs.map((climb) => climb.uuid)).toEqual(['climb-9']);

    await removeFavoriteLocal(db, at25);
    expect((await searchClimbsLocal(db, liked)).climbs).toEqual([]);
  });

  it('a remove at 25° cancels the queued add at 40°, leaving only the remove', async () => {
    await addFavoriteLocal(db, at40);
    await removeFavoriteLocal(db, at25);

    const queued = await db.getAllAsync<Row>('SELECT operation, idempotency_key FROM pending_mutations');
    expect(queued).toEqual([{ operation: 'delete', idempotency_key: favoriteRemoveKey(at25) }]);
  });

  it('add at 40°, remove at 25°, add at 40° again nets one add', async () => {
    await addFavoriteLocal(db, at40);
    await removeFavoriteLocal(db, at25);
    await addFavoriteLocal(db, at40);

    const queued = await db.getAllAsync<Row>('SELECT operation, idempotency_key FROM pending_mutations');
    expect(queued).toEqual([{ operation: 'create', idempotency_key: favoriteAddKey(at40) }]);
  });
});

describe('favorite idempotency keys', () => {
  it('derive add/del keys from the target so add and remove never collide', () => {
    const target = { boardName: 'tension', climbUuid: 'c', angle: 25 };
    expect(favoriteAddKey(target)).toBe('add:user_favorites:tension:c:25');
    expect(favoriteRemoveKey(target)).toBe('del:user_favorites:tension:c:25');
    expect(favoriteAddKey(target)).not.toBe(favoriteRemoveKey(target));
  });
});

describe('useOfflineFollowUser', () => {
  it('inserts (following_id, ...) without a synthetic id or follower_id', async () => {
    const followUser = useOfflineFollowUser(db, parkedGraphqlFetch);

    await followUser('user-42');

    const follow = await db.getFirstAsync<Row>('SELECT * FROM user_follows WHERE following_id = ?', ['user-42']);
    expect(follow).not.toBeNull();
    expect(follow?.follower_id).toBeNull();

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('add:user_follows:user-42');
  });
});

describe('useOfflineUnfollowUser', () => {
  it('deletes by following_id and dedupes repeat taps (reviewer I4)', async () => {
    await db.runAsync(
      "INSERT INTO user_follows (following_id, created_at, updated_at) VALUES ('user-42', 'now', 'now')",
    );

    const unfollowUser = useOfflineUnfollowUser(db, parkedGraphqlFetch);

    await unfollowUser('user-42');
    await unfollowUser('user-42');

    const remaining = await db.getAllAsync<Row>('SELECT * FROM user_follows');
    expect(remaining).toHaveLength(0);

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE operation = ?', ['delete']);
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('del:user_follows:user-42');
  });
});

// Issue #4331. `enqueue` is INSERT OR IGNORE against a UNIQUE idempotency key,
// so a dead-lettered favorite/follow used to own that key forever: every later
// tap wrote the local row, was dropped at enqueue time, and produced no queue
// row to drain — the heart stayed filled and the server never heard about it.
// These call sites now opt into `reviveDeadLetter`, and their cancel DELETEs
// clear a dead-lettered OPPOSITE key as well as a pending one.
describe('a dead-lettered key no longer swallows the next write', () => {
  const favorite = { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 };

  async function deadLetterExistingRow(idempotencyKey: string) {
    await db.runAsync(
      "UPDATE pending_mutations SET status = 'dead_letter', retry_count = 3, last_error = ? WHERE idempotency_key = ?",
      [LOCK_MESSAGE, idempotencyKey],
    );
  }

  function readRow(idempotencyKey: string) {
    return db.getFirstAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [idempotencyKey]);
  }

  it('a repeat favorite add revives the row instead of vanishing', async () => {
    await addFavoriteLocal(db, favorite);
    await deadLetterExistingRow(favoriteAddKey(favorite));
    reportEnqueueSuppressedMock.mockClear();

    await addFavoriteLocal(db, favorite);

    expect(reportEnqueueRevivedMock).toHaveBeenCalledWith('user_favorites', 'create');
    expect(reportEnqueueSuppressedMock).not.toHaveBeenCalled();
    expect(await readRow(favoriteAddKey(favorite))).toMatchObject({
      status: 'pending',
      retry_count: 0,
      last_error: null,
    });
    const rows = await db.getAllAsync<Row>('SELECT * FROM user_favorites');
    expect(rows).toHaveLength(1);
  });

  it('a repeat favorite remove revives its own key', async () => {
    await removeFavoriteLocal(db, favorite);
    await deadLetterExistingRow(favoriteRemoveKey(favorite));
    reportEnqueueSuppressedMock.mockClear();

    await removeFavoriteLocal(db, favorite);

    expect(reportEnqueueRevivedMock).toHaveBeenCalledWith('user_favorites', 'delete');
    expect(await readRow(favoriteRemoveKey(favorite))).toMatchObject({ status: 'pending' });
  });

  it('a repeat follow revives its own key', async () => {
    const followUser = useOfflineFollowUser(db, parkedGraphqlFetch);
    await followUser('user-42');
    await deadLetterExistingRow('add:user_follows:user-42');
    reportEnqueueSuppressedMock.mockClear();

    await followUser('user-42');

    expect(reportEnqueueRevivedMock).toHaveBeenCalledWith('user_follows', 'create');
    expect(await readRow('add:user_follows:user-42')).toMatchObject({ status: 'pending' });
  });

  it('a repeat unfollow revives its own key', async () => {
    const unfollowUser = useOfflineUnfollowUser(db, parkedGraphqlFetch);
    await unfollowUser('user-42');
    await deadLetterExistingRow('del:user_follows:user-42');
    reportEnqueueSuppressedMock.mockClear();

    await unfollowUser('user-42');

    expect(reportEnqueueRevivedMock).toHaveBeenCalledWith('user_follows', 'delete');
    expect(await readRow('del:user_follows:user-42')).toMatchObject({ status: 'pending' });
  });

  // A dead letter is not in flight, so the cancel DELETE may clear it. Leaving
  // it behind would keep the "Sync issues" badge lit for an action the user has
  // since reversed — and poison the key on the next toggle back.
  it('removing a favorite clears a dead-lettered add, and adding clears a dead-lettered remove', async () => {
    await addFavoriteLocal(db, favorite);
    await deadLetterExistingRow(favoriteAddKey(favorite));

    await removeFavoriteLocal(db, favorite);

    expect(await readRow(favoriteAddKey(favorite))).toBeNull();
    expect(await getDeadLetterCount(db)).toBe(0);

    await deadLetterExistingRow(favoriteRemoveKey(favorite));
    await addFavoriteLocal(db, favorite);

    expect(await readRow(favoriteRemoveKey(favorite))).toBeNull();
    expect(await getDeadLetterCount(db)).toBe(0);
  });

  it('reports a live pending duplicate as pending, not as a loss', async () => {
    await addFavoriteLocal(db, favorite);
    reportEnqueueSuppressedMock.mockClear();

    await addFavoriteLocal(db, favorite);

    expect(reportEnqueueSuppressedMock).toHaveBeenCalledWith('user_favorites', 'create', 'pending');
    expect(reportEnqueueRevivedMock).not.toHaveBeenCalled();
  });

  it('never fires on a fresh insert', async () => {
    await addFavoriteLocal(db, favorite);
    expect(reportEnqueueSuppressedMock).not.toHaveBeenCalled();
    expect(reportEnqueueRevivedMock).not.toHaveBeenCalled();
  });
});
