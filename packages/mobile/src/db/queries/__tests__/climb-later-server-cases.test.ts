// The cases of the server's own test of the list
// (packages/backend/src/__tests__/climb-later-list.test.ts), asked of the phone's
// SQLite reader. The two must agree on every one: change them together.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { markUserDataComplete, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { ClimbLaterStore } from '@boardsesh/climb-actions';
import { readClimbLaterLocal } from '../get-climb-later-local';

const MONDAY = '2026-03-02T10:00:00.000Z';
const TUESDAY = '2026-03-03T10:00:00.000Z';
const WEDNESDAY = '2026-03-04T10:00:00.000Z';
const OWNER = 'viewer';
const STRANGER = 'stranger';

/** Duplicates and the climb the server shows for them, as in the server's fixtures. */
const CANONICAL: Record<string, string> = { 'cl-a-old': 'cl-a', 'cl-m-old': 'cl-m', 'cl-m-oldest': 'cl-m' };

let db: TestSqliteDb;

/** A favourite as the pull leaves it. */
type Heart = { climbUuid: string; at: string; boardType?: string; angle?: number };
const heart = ({ climbUuid, at, boardType = 'kilter', angle = 0 }: Heart) =>
  db.runAsync(
    `INSERT INTO user_favorites
       (board_name, climb_uuid, angle, user_id, created_at, updated_at, canonical_climb_uuid) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [boardType, climbUuid, angle, OWNER, at, at, CANONICAL[climbUuid] ?? climbUuid],
  );

type Tick = {
  uuid: string;
  climbUuid: string;
  climbedAt: string;
  boardType?: string;
  status?: string;
  angle?: number;
  userId?: string;
  pulled?: boolean;
};
/** `pulled`: the tick came back from the server, which names the climb it shows. */
const tick = ({ uuid, climbUuid, climbedAt, pulled = true, ...rest }: Tick) => {
  const { boardType = 'kilter', status = 'send', angle = 40, userId = OWNER } = rest;
  const shownUuid = pulled ? (CANONICAL[climbUuid] ?? climbUuid) : climbUuid;
  return db.runAsync(
    `INSERT INTO boardsesh_ticks
       (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [uuid, userId, boardType, shownUuid, angle, status, climbedAt, climbedAt],
  );
};
const deleteTick = (uuid: string) => db.runAsync('DELETE FROM boardsesh_ticks WHERE uuid = ?', [uuid]);

/** Entries as the server gives them: one per climb, under the uuid it shows. */
async function entries() {
  const store = new ClimbLaterStore();
  store.replaceAll((await readClimbLaterLocal(db, OWNER)) ?? [], store.getWriteStamp());
  return store.getSaves().map(({ canonicalUuid, ...entry }) => ({
    ...entry,
    climbUuid: canonicalUuid ?? entry.climbUuid,
  }));
}
const listed = async () => (await entries()).map(({ climbUuid }) => climbUuid);
const sent = async () => (await entries()).filter((entry) => entry.isSent).map((entry) => entry.climbUuid);

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, OWNER);
  await markUserDataComplete(db);
});
afterEach(() => db.close());

describe('a sent climb', () => {
  beforeEach(async () => {
    await heart({ climbUuid: 'cl-a', at: TUESDAY });
    await heart({ climbUuid: 'cl-b', at: MONDAY });
  });

  it.each([
    ['a send after it was saved', { climbedAt: WEDNESDAY }],
    ['a flash, at another angle', { climbedAt: WEDNESDAY, status: 'flash', angle: 15 }],
    ['a send from long before it was saved', { climbedAt: '2019-01-01T00:00:00.000Z' }],
    ['a send logged on a duplicate', { climbedAt: WEDNESDAY, climbUuid: 'cl-a-old' }],
  ] as const)('stays in its place and is marked, for %s', async (_label, logged) => {
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-a', ...logged });
    expect(await listed()).toEqual(['cl-a', 'cl-b']);
    expect(await sent()).toEqual(['cl-a']);

    await deleteTick('cl-tick');
    expect(await sent()).toEqual([]);
  });

  it('is not one with only attempts, or that somebody else sent, or whose uuid was sent on another board', async () => {
    await tick({ uuid: 'cl-tick-1', climbUuid: 'cl-a', climbedAt: WEDNESDAY, status: 'attempt' });
    await tick({ uuid: 'cl-tick-2', climbUuid: 'cl-a', climbedAt: WEDNESDAY, userId: STRANGER });
    await tick({ uuid: 'cl-tick-3', climbUuid: 'cl-a', climbedAt: WEDNESDAY, boardType: 'tension' });
    expect(await sent()).toEqual([]);
  });

  it('is found through a MoonBoard chain of duplicates', async () => {
    await heart({ climbUuid: 'cl-m-old', boardType: 'moonboard', at: WEDNESDAY });
    await tick({ uuid: 'cl-tick', climbUuid: 'cl-m-oldest', boardType: 'moonboard', climbedAt: MONDAY });
    expect(await sent()).toEqual(['cl-m']);
  });
});

describe('one climb hearted more than once', () => {
  it('is one entry, with the time and angle of the newest heart', async () => {
    await heart({ climbUuid: 'cl-a', angle: 40, at: MONDAY });
    await heart({ climbUuid: 'cl-a', angle: 25, at: WEDNESDAY });
    await heart({ climbUuid: 'cl-a-old', angle: 30, at: TUESDAY });
    await heart({ climbUuid: 'cl-b', at: TUESDAY });
    expect(await entries()).toEqual([
      { boardType: 'kilter', climbUuid: 'cl-a', angle: 25, isMirror: false, savedAt: WEDNESDAY, isSent: false },
      { boardType: 'kilter', climbUuid: 'cl-b', angle: null, isMirror: false, savedAt: TUESDAY, isSent: false },
    ]);
  });

  it('takes the larger angle, then no angle, when two hearts share a time', async () => {
    await heart({ climbUuid: 'cl-a', angle: 0, at: MONDAY });
    await heart({ climbUuid: 'cl-a', angle: 25, at: MONDAY });
    await heart({ climbUuid: 'cl-a', angle: 40, at: MONDAY });
    expect((await entries())[0]?.angle).toBe(40);
  });
});

it('gives every saved time three decimals, as the server does, whatever Postgres sent', async () => {
  await heart({ climbUuid: 'cl-a', at: '2026-03-01 10:00:00.12' });
  await heart({ climbUuid: 'cl-b', at: '2026-03-02T10:00:00Z' });
  await heart({ climbUuid: 'cl-t', boardType: 'tension', at: '2026-03-03T10:00:00.999999Z' });
  expect((await entries()).map((entry) => entry.savedAt)).toEqual([
    '2026-03-03T10:00:00.999Z',
    '2026-03-02T10:00:00.000Z',
    '2026-03-01T10:00:00.120Z',
  ]);
});
