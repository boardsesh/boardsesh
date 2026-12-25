// The cases of the server's own test of the list
// (packages/backend/src/__tests__/climb-later-list.test.ts), asked of the phone's
// SQLite reader. The two must agree on every one: change them together.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { markUserDataComplete, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { ClimbLaterStore } from '@boardsesh/climb-actions';
import { readClimbLaterLocal } from '../get-climb-later-local';

const BEFORE = '2026-03-03T09:59:59.000Z';
const SAVED = '2026-03-03T10:00:00.000Z';
const AFTER = '2026-03-03T10:00:01.000Z';
const OWNER = 'viewer';

/** Duplicates and the climb the server shows for them, as in the server's fixtures. */
const CANONICAL: Record<string, string> = { 'cl-a-old': 'cl-a', 'cl-m-oldest': 'cl-m' };

let db: TestSqliteDb;

type Save = { climbUuid: string; savedAt: string; boardType?: string; angle?: number | null; isMirror?: boolean };
const save = ({ climbUuid, savedAt, boardType = 'kilter', angle = null, isMirror = false }: Save) =>
  db.runAsync(
    `INSERT OR REPLACE INTO user_climb_later
       (board_type, climb_uuid, angle, is_mirror, saved_at, user_id, canonical_climb_uuid) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [boardType, climbUuid, angle, isMirror ? 1 : 0, savedAt, OWNER, CANONICAL[climbUuid] ?? climbUuid],
  );

type Tick = {
  uuid: string;
  climbUuid: string;
  climbedAt: string;
  boardType?: string;
  createdAt?: string;
  status?: string;
  angle?: number;
  userId?: string;
  pulled?: boolean;
};
/** `pulled`: the tick came back from the server, which names the climb it shows. */
const tick = ({ uuid, climbUuid, climbedAt, pulled = true, ...rest }: Tick) => {
  const { boardType = 'kilter', createdAt = climbedAt, status = 'send', angle = 40, userId = OWNER } = rest;
  return db.runAsync(
    `INSERT OR REPLACE INTO boardsesh_ticks
       (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uuid,
      userId,
      boardType,
      pulled ? (CANONICAL[climbUuid] ?? climbUuid) : climbUuid,
      angle,
      status,
      climbedAt,
      createdAt,
    ],
  );
};
const deleteTick = (uuid: string) => db.runAsync('DELETE FROM boardsesh_ticks WHERE uuid = ?', [uuid]);

/** Entries as the server gives them: one per climb, under the uuid it shows. */
async function entries() {
  const store = new ClimbLaterStore();
  store.replaceAll((await readClimbLaterLocal(db, OWNER))?.saves ?? [], store.getWriteStamp());
  return store.getSaves().map(({ canonicalUuid, ...entry }) => ({
    ...entry,
    climbUuid: canonicalUuid ?? entry.climbUuid,
  }));
}
const listed = async () => (await entries()).map(({ climbUuid }) => climbUuid);

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, OWNER);
  await markUserDataComplete(db);
  await db.runAsync("INSERT INTO sync_meta (key, value) VALUES ('checkpoint:climb-later-mode', 'read')");
});
afterEach(() => db.close());

describe('a send takes the climb off', () => {
  beforeEach(() => save({ climbUuid: 'cl-a', savedAt: SAVED }));

  it.each(['send', 'flash'])('a %s after the save, at any angle, until it is deleted', async (status) => {
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-a', climbedAt: AFTER, status, angle: 15 });
    expect(await listed()).toEqual([]);
    await deleteTick('cl-tick');
    expect(await listed()).toEqual(['cl-a']);
  });

  it('not a send before the save, or at its very moment', async () => {
    await tick({ uuid: 'cl-tick-1', climbUuid: 'cl-a', climbedAt: BEFORE });
    await tick({ uuid: 'cl-tick-2', climbUuid: 'cl-a', climbedAt: SAVED });
    // The same moment as the server's sync writes it, without trailing zeros.
    await tick({ uuid: 'cl-tick-3', climbUuid: 'cl-a', climbedAt: '2026-03-03T10:00:00Z' });
    expect(await listed()).toEqual(['cl-a']);
  });

  it('not an attempt, a send of another climb, or somebody else’s send', async () => {
    await tick({ uuid: 'cl-tick-1', climbUuid: 'cl-a', climbedAt: AFTER, status: 'attempt' });
    await tick({ uuid: 'cl-tick-2', climbUuid: 'cl-b', climbedAt: AFTER });
    await tick({ uuid: 'cl-tick-3', climbUuid: 'cl-a', climbedAt: AFTER, boardType: 'tension' });
    await tick({ uuid: 'cl-tick-4', climbUuid: 'cl-a', climbedAt: AFTER, userId: 'stranger' });
    expect(await listed()).toEqual(['cl-a']);
  });

  it('comes back when it is saved again after the send', async () => {
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-a', climbedAt: AFTER });
    await save({ climbUuid: 'cl-a', savedAt: '2026-03-04T10:00:00.000Z' });
    expect(await listed()).toEqual(['cl-a']);
  });
});

describe('a MoonBoard send imported at noon', () => {
  const NOON = '2026-03-03T12:00:00.000Z';
  const SAVED_AT_THREE = '2026-03-03T15:00:00.000Z';
  const IMPORTED_LATER = '2026-03-03T20:00:00.000Z';
  const moonboard = { boardType: 'moonboard', climbedAt: NOON, createdAt: IMPORTED_LATER };
  beforeEach(() => save({ climbUuid: 'cl-m', boardType: 'moonboard', savedAt: SAVED_AT_THREE }));

  it.each(['cl-m', 'cl-m-oldest'])('takes off a climb saved the same afternoon, imported as %s', async (climbUuid) => {
    await tick({ uuid: 'cl-import', climbUuid, ...moonboard });
    expect(await listed()).toEqual([]);
  });

  it.each([
    ['imported before the save', { createdAt: '2026-03-03T14:00:00.000Z' }],
    ['from the day before', { climbedAt: '2026-03-02T12:00:00.000Z' }],
    ['with a real time, a second past noon', { climbedAt: '2026-03-03T12:00:01.000Z' }],
  ])('leaves it on for one %s', async (_label, override) => {
    await tick({ uuid: 'cl-import', climbUuid: 'cl-m', ...moonboard, ...override });
    expect(await listed()).toEqual(['cl-m']);
  });

  it('is for MoonBoard only', async () => {
    await save({ climbUuid: 'cl-b', savedAt: SAVED_AT_THREE });
    await tick({ uuid: 'cl-noon', climbUuid: 'cl-b', climbedAt: NOON, createdAt: IMPORTED_LATER });
    expect(await listed()).toContain('cl-b');
  });
});

describe('duplicates of one climb', () => {
  it('shows one entry, the newest save’s', async () => {
    await save({ climbUuid: 'cl-a', angle: 40, savedAt: BEFORE });
    await save({ climbUuid: 'cl-a-old', angle: 25, isMirror: true, savedAt: SAVED });
    expect(await entries()).toEqual([
      { boardType: 'kilter', climbUuid: 'cl-a', angle: 25, isMirror: true, savedAt: SAVED },
    ]);
  });

  it.each([
    ['pulled from the server', true],
    ['logged on this phone a moment ago', false],
  ])('a send logged on either takes it off, %s', async (_label, pulled) => {
    await save({ climbUuid: 'cl-a-old', savedAt: SAVED });
    for (const climbUuid of ['cl-a', 'cl-a-old']) {
      await tick({ uuid: 'cl-tick', climbUuid, climbedAt: AFTER, pulled });
      expect(await listed()).toEqual([]);
      await deleteTick('cl-tick');
      expect(await listed()).toEqual(['cl-a']);
    }
  });
});
