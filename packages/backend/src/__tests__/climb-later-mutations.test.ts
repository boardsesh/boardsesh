import { afterAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { db } from '../db/client';
import { deleteClimbReferenceRows } from '../graphql/resolvers/climbs/climb-cleanup';
import {
  clear,
  clearClimbLaterFixtures,
  ctxFor,
  entries,
  listed,
  OWNER,
  remove,
  resetClimbLaterFixtures,
  save,
  seedClimb,
  storedSaves,
  STRANGER,
  tick,
  tombstones,
  WALL_CLIMB,
} from './climb-later-fixtures';
import { climbLaterMutations } from '../graphql/resolvers/climb-later/mutations';

// Integration tests (real DB) for Climb later's writes (#6002). A phone queues
// them offline, so they arrive late, twice and out of order.

const MONDAY = '2026-03-02T10:00:00.000Z';
const TUESDAY = '2026-03-03T10:00:00.000Z';
const WEDNESDAY = '2026-03-04T10:00:00.000Z';

beforeEach(resetClimbLaterFixtures);
afterAll(clearClimbLaterFixtures);

describe('addClimbLater', () => {
  it('keeps one save per climb, with the angle, mirror and time of the newest', async () => {
    await expect(save({ climbUuid: 'cl-a', angle: 40, savedAt: MONDAY })).resolves.toBe(true);
    await expect(save({ climbUuid: 'cl-a', angle: 25, isMirror: true, savedAt: TUESDAY })).resolves.toBe(true);

    expect(await storedSaves()).toEqual([
      { board_type: 'kilter', climb_uuid: 'cl-a', angle: 25, is_mirror: true, saved_at: TUESDAY },
    ]);
  });

  it('ignores an older save that arrives late, and a save delivered twice', async () => {
    await save({ climbUuid: 'cl-a', angle: 25, isMirror: true, savedAt: TUESDAY });
    const before = await storedSaves();
    await expect(save({ climbUuid: 'cl-a', angle: 40, savedAt: MONDAY })).resolves.toBe(true);
    expect(await storedSaves()).toEqual(before);
    await expect(save({ climbUuid: 'cl-a', angle: 25, isMirror: true, savedAt: TUESDAY })).resolves.toBe(true);
    expect(await storedSaves()).toEqual(before);
  });

  it('counts a time in the future as now', async () => {
    const before = Date.now();
    await save({ climbUuid: 'cl-a', savedAt: '2099-01-01T00:00:00.000Z' });
    const [entry] = await entries();

    expect(Date.parse(entry!.savedAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(entry!.savedAt)).toBeLessThanOrEqual(Date.now());
  });

  it('reads an offset as the same moment, and no time as now', async () => {
    await save({ climbUuid: 'cl-a', savedAt: '2026-03-02T12:00:00.000+02:00' });
    const before = Date.now();
    await save({ climbUuid: 'cl-b' });

    const saved = await storedSaves();
    expect(saved[0]?.saved_at).toBe(MONDAY);
    expect(Date.parse(saved[1]!.saved_at)).toBeGreaterThanOrEqual(before);
  });

  it('stores the uuid as sent: a duplicate, or one the database does not hold', async () => {
    await save({ climbUuid: 'cl-a-old', savedAt: MONDAY });
    await save({ climbUuid: 'cl-unknown', savedAt: MONDAY });

    expect((await storedSaves()).map((row) => row.climb_uuid)).toEqual(['cl-a-old', 'cl-unknown']);
    expect(await listed()).toEqual(['cl-a']);
  });

  it('refuses a spray climb that is gone with CLIMB_NOT_FOUND', async () => {
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid = ${WALL_CLIMB}`);

    await expect(save({ climbUuid: WALL_CLIMB, boardType: 'spray' })).rejects.toMatchObject({
      extensions: { code: 'CLIMB_NOT_FOUND' },
    });
    expect(await storedSaves()).toEqual([]);
  });

  it('waits for a spray climb delete under way, then is refused', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const climbLocked = new Promise<void>((resolve) => (locked = resolve));
    const deletion = db.transaction(async (tx) => {
      await tx.execute(sql`SELECT uuid FROM board_climbs WHERE uuid = ${WALL_CLIMB} FOR UPDATE`);
      locked();
      await held;
      await tx.execute(sql`DELETE FROM board_climbs WHERE uuid = ${WALL_CLIMB}`);
    });
    await climbLocked;
    const saving = save({ climbUuid: WALL_CLIMB, boardType: 'spray' }).then(
      () => 'saved',
      () => 'refused',
    );
    const early = await Promise.race([
      saving,
      new Promise<string>((resolve) => setTimeout(() => resolve('waiting'), 200)),
    ]);
    release();
    await deletion;

    expect(early).toBe('waiting');
    expect(await saving).toBe('refused');
    expect(await storedSaves()).toEqual([]);
  });

  it('refuses an anonymous caller and input it cannot use', async () => {
    const input = { boardType: 'kilter', climbUuid: 'cl-a' };
    await expect(climbLaterMutations.addClimbLater(undefined, { input }, ctxFor(null))).rejects.toThrow(
      /Authentication required/,
    );
    await expect(save({ climbUuid: 'cl-a', boardType: 'nope' })).rejects.toThrow();
    await expect(save({ climbUuid: 'cl-a', savedAt: 'yesterday' })).rejects.toThrow();
    await expect(save({ climbUuid: 'cl-a', savedAt: '2026-03-02T10:00:00' })).rejects.toThrow();
    expect(await storedSaves()).toEqual([]);
  });

  it('refuses a time before 2016, in all three writes', async () => {
    const tooEarly = '2015-12-31T23:59:59.999Z';
    const badInput = { extensions: { code: 'BAD_USER_INPUT' } };
    await expect(save({ climbUuid: 'cl-a', savedAt: tooEarly })).rejects.toMatchObject(badInput);
    await expect(remove({ climbUuid: 'cl-a', savedAt: tooEarly })).rejects.toMatchObject(badInput);
    await expect(clear(tooEarly)).rejects.toMatchObject(badInput);
    expect(await storedSaves()).toEqual([]);

    await save({ climbUuid: 'cl-a', savedAt: '2016-01-01T00:00:00.000Z' });
    expect(await listed()).toEqual(['cl-a']);
  });

  it('allows 120 saves a minute', async () => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await save({ climbUuid: 'cl-a', savedAt: MONDAY });
    }
    await expect(save({ climbUuid: 'cl-a', savedAt: MONDAY })).rejects.toThrow(/rate limit/i);
  });
});

describe('removeClimbLater', () => {
  it('keeps a save newer than the one being removed', async () => {
    await save({ climbUuid: 'cl-a', savedAt: MONDAY });
    // Another phone saved it again before this remove got through.
    await save({ climbUuid: 'cl-a', savedAt: WEDNESDAY });

    await expect(remove({ climbUuid: 'cl-a', savedAt: MONDAY })).resolves.toBe(true);
    expect((await storedSaves()).map((row) => row.saved_at)).toEqual([WEDNESDAY]);
    expect(await tombstones()).toEqual([]);
  });

  it('matches its own save to the millisecond, for a save the server timed', async () => {
    await save({ climbUuid: 'cl-a' });
    await save({ climbUuid: 'cl-b' });
    const byUuid = new Map((await entries()).map((entry) => [entry.climbUuid, entry.savedAt]));

    await remove({ climbUuid: 'cl-a', savedAt: byUuid.get('cl-a') });
    expect(await listed()).toEqual(['cl-b']);

    // One millisecond before the save is a different, older save.
    const justBefore = new Date(Date.parse(byUuid.get('cl-b')!) - 1).toISOString();
    await remove({ climbUuid: 'cl-b', savedAt: justBefore });
    expect(await listed()).toEqual(['cl-b']);
  });

  it('removes whatever is there without a savedAt, and nothing twice', async () => {
    await save({ climbUuid: 'cl-a', savedAt: WEDNESDAY });
    await expect(remove({ climbUuid: 'cl-a' })).resolves.toBe(true);
    await expect(remove({ climbUuid: 'cl-a' })).resolves.toBe(true);

    expect(await storedSaves()).toEqual([]);
    expect(await tombstones()).toEqual(['kilter:cl-a']);
  });

  it.each([
    ['the canonical climb', 'cl-a'],
    ['a duplicate', 'cl-a-old'],
  ])('takes every duplicate saved, named by %s, each with its own tombstone', async (_label, climbUuid) => {
    await save({ climbUuid: 'cl-a', savedAt: MONDAY });
    await save({ climbUuid: 'cl-a-old', savedAt: TUESDAY });
    await save({ climbUuid: 'cl-b', savedAt: TUESDAY });
    const [shown] = (await entries()).filter((entry) => entry.climbUuid === 'cl-a');

    await remove({ climbUuid, savedAt: shown!.savedAt });
    expect(await listed()).toEqual(['cl-b']);
    expect(await tombstones()).toEqual(['kilter:cl-a', 'kilter:cl-a-old']);
  });

  it('follows a MoonBoard chain of duplicates, and removes one whose chain never ends', async () => {
    await save({ climbUuid: 'cl-m-oldest', boardType: 'moonboard', savedAt: MONDAY });
    await seedClimb('cl-loop-1', 'moonboard', 2, 'moony');
    await seedClimb('cl-loop-2', 'moonboard', 2, 'moony');
    await db.execute(sql`
      INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', 'cl-loop-1', 'cl-loop-2', 'test'), ('moonboard', 'cl-loop-2', 'cl-loop-1', 'test')
    `);
    await save({ climbUuid: 'cl-loop-1', boardType: 'moonboard', savedAt: MONDAY });

    await remove({ climbUuid: 'cl-m', boardType: 'moonboard' });
    await remove({ climbUuid: 'cl-loop-1', boardType: 'moonboard' });
    expect(await storedSaves()).toEqual([]);
  });

  it("leaves another board's climb and another climber's save alone", async () => {
    await save({ climbUuid: 'cl-a', savedAt: MONDAY });
    await save({ climbUuid: 'cl-a', savedAt: MONDAY }, STRANGER);
    await remove({ climbUuid: 'cl-a', boardType: 'tension' });
    expect(await listed()).toEqual(['cl-a']);

    await remove({ climbUuid: 'cl-a' });
    expect(await listed()).toEqual([]);
    expect(await listed(STRANGER)).toEqual(['cl-a']);
  });
});

describe('clearClimbLater', () => {
  it('clears up to and including the newest save the climber saw, on every board', async () => {
    await save({ climbUuid: 'cl-a', savedAt: MONDAY });
    await save({ climbUuid: 'cl-t', boardType: 'tension' });
    await save({ climbUuid: 'cl-a' }, STRANGER);
    const [newest] = await entries();

    await expect(clear(newest!.savedAt)).resolves.toBe(2);
    expect(await storedSaves()).toEqual([]);
    expect(await tombstones()).toEqual(['kilter:cl-a', 'tension:cl-t']);
    expect(await listed(STRANGER)).toEqual(['cl-a']);
  });

  it('keeps a climb saved after the climber looked, and counts those sent since', async () => {
    await save({ climbUuid: 'cl-a', savedAt: MONDAY });
    await save({ climbUuid: 'cl-b', savedAt: MONDAY });
    await tick({ uuid: 'cl-tick-b', climbUuid: 'cl-b', climbedAt: TUESDAY });
    await save({ climbUuid: 'cl-c', savedAt: WEDNESDAY });

    await expect(clear(TUESDAY)).resolves.toBe(2);
    expect(await listed()).toEqual(['cl-c']);
    await expect(clear(TUESDAY)).resolves.toBe(0);
  });

  it('refuses a time it cannot read', async () => {
    await expect(clear('soon')).rejects.toThrow();
  });
});

it('drops the saves of a climb that is deleted, with a tombstone for each climber', async () => {
  await save({ climbUuid: WALL_CLIMB, boardType: 'spray', savedAt: MONDAY });
  await save({ climbUuid: WALL_CLIMB, boardType: 'spray', savedAt: MONDAY }, STRANGER);
  await save({ climbUuid: 'cl-a', savedAt: MONDAY });

  await db.transaction((tx) => deleteClimbReferenceRows(tx, 'spray', WALL_CLIMB));

  expect((await storedSaves(OWNER)).map((row) => row.climb_uuid)).toEqual(['cl-a']);
  expect(await tombstones(OWNER)).toEqual([`spray:${WALL_CLIMB}`]);
  expect(await tombstones(STRANGER)).toEqual([`spray:${WALL_CLIMB}`]);
});
