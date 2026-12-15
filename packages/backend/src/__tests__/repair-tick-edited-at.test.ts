import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { rowsFromResult } from '@boardsesh/db/client';
import { db } from '../db/client';
import { countGuards, parseArgs, repairClimber, runRepair } from '../scripts/repair-tick-edited-at';

// Runs against the backend test Postgres, which applies migrations 0373 and 0374
// verbatim, so the repair goes through the production triggers: the repair setting
// has to keep the written edited_at, and updated_at and logbook_changes must not move.

const CLIMBER = 'repair-edited-at-climber';
const OTHER_CLIMBER = 'repair-edited-at-other';

// One 2026-09-07 backfill transaction: the session's created_at and the bumped
// updated_at are the same NOW().
const BACKFILL_NOW = '2026-09-07 02:31:12.123456';
const LIVE_NOW = '2026-10-20 18:05:09.654321';
const SYNCED_EARLY = '2026-08-01 10:00:00';
const SYNCED_LATE = '2026-08-15 10:00:00';

const TICKS = {
  aurora: 'aaaaaaaa-1111-4111-8111-000000000001',
  both: 'aaaaaaaa-1111-4111-8111-000000000002',
  kilter: 'aaaaaaaa-1111-4111-8111-000000000003',
  realEdit: 'aaaaaaaa-1111-4111-8111-000000000004',
  live: 'aaaaaaaa-1111-4111-8111-000000000005',
  explicitSession: 'aaaaaaaa-1111-4111-8111-000000000006',
  otherClimbersSession: 'aaaaaaaa-1111-4111-8111-000000000007',
  notFrozen: 'aaaaaaaa-1111-4111-8111-000000000008',
} as const;
const REPAIRED = [TICKS.aurora, TICKS.both, TICKS.kilter];
const LEFT_ALONE = [TICKS.realEdit, TICKS.live, TICKS.explicitSession, TICKS.otherClimbersSession, TICKS.notFrozen];

type TickState = { uuid: string; updated_at: string; edited_at: string | null; changes: number };

async function readTicks(): Promise<Map<string, TickState>> {
  const rows = rowsFromResult<TickState>(
    await db.execute(sql`
      SELECT t.uuid, t.updated_at::text AS updated_at, t.edited_at::text AS edited_at,
             (SELECT count(*)::int FROM logbook_changes c WHERE c.tick_uuid = t.uuid) AS changes
        FROM boardsesh_ticks t
       WHERE t.user_id = ${CLIMBER}
    `),
  );
  return new Map(rows.map((row) => [row.uuid, row]));
}

async function insertTick(
  uuid: string,
  updatedAt: string,
  synced: { aurora?: string; kilter?: string },
  editedAt: string | null = null,
): Promise<void> {
  await db.execute(sql`
    INSERT INTO boardsesh_ticks
      (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, updated_at,
       aurora_synced_at, kilter_synced_at)
    VALUES
      (${uuid}, ${CLIMBER}, 'kilter', ${`repair-climb-${uuid}`}, 40, 'send', '2026-07-01 18:00:00', ${updatedAt},
       ${synced.aurora ?? null}, ${synced.kilter ?? null})
  `);
  if (editedAt) {
    // A pre-repair regroup after 0374 carries the false time into edited_at.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL boardsesh.tick_edited_at_repair = 'on'`);
      await tx.execute(sql`UPDATE boardsesh_ticks SET edited_at = ${editedAt} WHERE uuid = ${uuid}`);
    });
  }
}

async function insertSession(id: string, owner: string, createdAt: string, origin: 'inferred' | 'explicit') {
  await db.execute(sql`
    INSERT INTO board_sessions (id, board_path, created_at, last_activity, origin, created_by_user_id)
    VALUES (${id}, ${origin === 'explicit' ? '/kilter/1/1/1/40' : null}, ${createdAt}, ${createdAt},
            ${origin}, ${owner})
  `);
}

beforeEach(async () => {
  for (const owner of [CLIMBER, OTHER_CLIMBER]) {
    await db.execute(sql`DELETE FROM logbook_changes WHERE user_id = ${owner}`);
    await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${owner}`);
    await db.execute(sql`DELETE FROM board_sessions WHERE created_by_user_id = ${owner}`);
    await db.execute(sql`
      INSERT INTO users (id, email, name, created_at, updated_at)
      VALUES (${owner}, ${owner + '@test.com'}, 'Repair Tester', now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
  }

  await insertSession('repair-backfill-session', CLIMBER, BACKFILL_NOW, 'inferred');
  await insertSession('repair-live-session', CLIMBER, LIVE_NOW, 'inferred');
  await insertSession('repair-explicit-session', CLIMBER, '2026-09-07 03:00:00.5', 'explicit');
  await insertSession('repair-other-session', OTHER_CLIMBER, '2026-09-07 04:00:00.25', 'inferred');

  await insertTick(TICKS.aurora, BACKFILL_NOW, { aurora: SYNCED_EARLY });
  await insertTick(TICKS.both, '2026-09-07 06:30:00', { aurora: SYNCED_LATE, kilter: SYNCED_EARLY }, BACKFILL_NOW);
  await insertTick(TICKS.kilter, BACKFILL_NOW, { kilter: SYNCED_LATE });
  // Edited in the window, one microsecond off the session: a real edit.
  await insertTick(TICKS.realEdit, '2026-09-07 02:31:12.123457', { aurora: SYNCED_EARLY });
  // A live reconcile shares its transaction with updateTick, so the signature cannot
  // tell a regroup from an edit there.
  await insertTick(TICKS.live, LIVE_NOW, { aurora: SYNCED_EARLY });
  await insertTick(TICKS.explicitSession, '2026-09-07 03:00:00.5', { aurora: SYNCED_EARLY });
  await insertTick(TICKS.otherClimbersSession, '2026-09-07 04:00:00.25', { aurora: SYNCED_EARLY });
  // Bumped by the backfill, then synced again: no guard reads it as edited.
  await insertTick(TICKS.notFrozen, BACKFILL_NOW, { aurora: '2026-09-08 10:00:00' });
});

describe('repair-tick-edited-at', () => {
  it('counts each guard and the signature without writing in simulate mode', async () => {
    const before = await readTicks();

    expect(await countGuards(CLIMBER)).toEqual({
      auroraFrozen: 6,
      kilterFrozen: 2,
      eitherFrozen: 7,
      auroraRepairable: 2,
      kilterRepairable: 2,
      repairable: 3,
    });
    expect(await runRepair(parseArgs(['--user', CLIMBER]))).toBe(0);

    expect(await readTicks()).toEqual(before);
  });

  it('sets edited_at to the lowest sync time on signature rows only', async () => {
    const before = await readTicks();

    expect(await runRepair(parseArgs(['--user', CLIMBER, '--apply']))).toBe(0);

    const after = await readTicks();
    expect(after.get(TICKS.aurora)?.edited_at).toBe(SYNCED_EARLY);
    expect(after.get(TICKS.both)?.edited_at).toBe(SYNCED_EARLY);
    expect(after.get(TICKS.kilter)?.edited_at).toBe(SYNCED_LATE);
    for (const uuid of REPAIRED) {
      expect(after.get(uuid)?.updated_at).toBe(before.get(uuid)?.updated_at);
      expect(after.get(uuid)?.changes).toBe(before.get(uuid)?.changes);
    }
    for (const uuid of LEFT_ALONE) {
      expect(after.get(uuid)).toEqual(before.get(uuid));
    }
    expect(await countGuards(CLIMBER)).toEqual({
      auroraFrozen: 4,
      kilterFrozen: 0,
      eitherFrozen: 4,
      auroraRepairable: 0,
      kilterRepairable: 0,
      repairable: 0,
    });
  });

  it('works in small batches and writes nothing on a second run', async () => {
    expect(await repairClimber(CLIMBER, 1)).toBe(3);
    const repaired = await readTicks();

    expect(await repairClimber(CLIMBER, 1)).toBe(0);
    expect(await readTicks()).toEqual(repaired);
  });

  it('finds the climbers itself and resumes from a climber id', async () => {
    expect(await runRepair(parseArgs(['--apply', '--resume-from', CLIMBER, '--limit', '1']))).toBe(0);

    const after = await readTicks();
    for (const uuid of REPAIRED) {
      expect(after.get(uuid)?.edited_at).not.toBeNull();
    }
  });
});

describe('repair-tick-edited-at parseArgs', () => {
  it('simulates unless --apply is given', () => {
    expect(parseArgs([]).apply).toBe(false);
    expect(parseArgs(['--simulate']).apply).toBe(false);
    expect(parseArgs(['--apply']).apply).toBe(true);
  });

  it('rejects conflicting and out-of-range options', () => {
    expect(() => parseArgs(['--apply', '--simulate'])).toThrow('mutually exclusive');
    expect(() => parseArgs(['--user', 'a', '--resume-from', 'b'])).toThrow('mutually exclusive');
    expect(() => parseArgs(['--user', 'a', '--limit', '1'])).toThrow('mutually exclusive');
    expect(() => parseArgs(['--batch-size', '0'])).toThrow('--batch-size');
    expect(() => parseArgs(['--batch-size', '5001'])).toThrow('--batch-size');
    expect(() => parseArgs(['--user'])).toThrow('requires a value');
    expect(() => parseArgs(['--force'])).toThrow('Unknown option');
  });
});
