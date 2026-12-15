import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rowsFromResult } from '@boardsesh/db/client';
import { db } from '../db/client';
import { countGuards, parseArgs, repairClimber, runRepair } from '../scripts/repair-tick-edited-at';
import { readUndoFile, UNDO_HEADER } from '../scripts/repair-tick-edited-at-undo';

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
  native: 'aaaaaaaa-1111-4111-8111-000000000009',
} as const;
const REPAIRED = [TICKS.aurora, TICKS.both, TICKS.kilter];
const LEFT_ALONE = [
  TICKS.realEdit,
  TICKS.live,
  TICKS.explicitSession,
  TICKS.otherClimbersSession,
  TICKS.notFrozen,
  TICKS.native,
];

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
  { editedAt = null, origin = 'json_import' }: { editedAt?: string | null; origin?: string } = {},
): Promise<void> {
  await db.execute(sql`
    INSERT INTO boardsesh_ticks
      (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, updated_at,
       aurora_synced_at, kilter_synced_at, origin)
    VALUES
      (${uuid}, ${CLIMBER}, 'kilter', ${`repair-climb-${uuid}`}, 40, 'send', '2026-07-01 18:00:00', ${updatedAt},
       ${synced.aurora ?? null}, ${synced.kilter ?? null}, ${origin}::tick_origin)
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

let scratch: string;
let undoCount = 0;
/** A fresh path for an undo list; the file itself does not exist yet. */
const undoPath = () => join(scratch, `undo-${++undoCount}.csv`);

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'repair-edited-at-'));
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

  await insertTick(TICKS.aurora, BACKFILL_NOW, { aurora: SYNCED_EARLY }, { origin: 'aurora_pull' });
  await insertTick(
    TICKS.both,
    '2026-09-07 06:30:00',
    { aurora: SYNCED_LATE, kilter: SYNCED_EARLY },
    { editedAt: BACKFILL_NOW },
  );
  await insertTick(TICKS.kilter, BACKFILL_NOW, { kilter: SYNCED_LATE }, { origin: 'kilter_pull' });
  // Edited in the window, one microsecond off the session: a real edit.
  await insertTick(TICKS.realEdit, '2026-09-07 02:31:12.123457', { aurora: SYNCED_EARLY });
  // A live reconcile shares its transaction with updateTick, so the signature cannot
  // tell a regroup from an edit there.
  await insertTick(TICKS.live, LIVE_NOW, { aurora: SYNCED_EARLY });
  await insertTick(TICKS.explicitSession, '2026-09-07 03:00:00.5', { aurora: SYNCED_EARLY });
  await insertTick(TICKS.otherClimbersSession, '2026-09-07 04:00:00.25', { aurora: SYNCED_EARLY });
  // Bumped by the backfill, then synced again: no guard reads it as edited.
  await insertTick(TICKS.notFrozen, BACKFILL_NOW, { aurora: '2026-09-08 10:00:00' });
  // Logged in Boardsesh and linked upstream later. The signature matches, but a later
  // Boardsesh edit never goes upstream, so the guard may be all that protects it.
  await insertTick(TICKS.native, BACKFILL_NOW, { aurora: SYNCED_EARLY }, { origin: 'native' });
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

describe('repair-tick-edited-at', () => {
  it('counts each guard and the signature without writing in simulate mode', async () => {
    const before = await readTicks();
    const path = undoPath();

    expect(await countGuards(CLIMBER)).toEqual({
      auroraFrozen: 7,
      kilterFrozen: 2,
      eitherFrozen: 8,
      auroraRepairable: 2,
      kilterRepairable: 2,
      repairable: 3,
    });
    expect(await runRepair({ ...parseArgs(['--user', CLIMBER]), undoFile: path })).toBe(0);

    expect(await readTicks()).toEqual(before);
    expect(existsSync(path)).toBe(false);
  });

  it('sets edited_at to the lowest sync time on provider signature rows only', async () => {
    const before = await readTicks();

    expect(await runRepair(parseArgs(['--user', CLIMBER, '--apply', '--undo-file', undoPath()]))).toBe(0);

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
      auroraFrozen: 5,
      kilterFrozen: 0,
      eitherFrozen: 5,
      auroraRepairable: 0,
      kilterRepairable: 0,
      repairable: 0,
    });
  });

  it('works in small batches and writes nothing on a second run', async () => {
    const fd = openSync(undoPath(), 'wx');
    try {
      expect(await repairClimber(CLIMBER, 1, fd)).toBe(3);
      const repaired = await readTicks();

      expect(await repairClimber(CLIMBER, 1, fd)).toBe(0);
      expect(await readTicks()).toEqual(repaired);
    } finally {
      closeSync(fd);
    }
  });

  it('keeps going after a short batch until a batch writes nothing', async () => {
    const transactions = vi.spyOn(db, 'transaction');
    const fd = openSync(undoPath(), 'wx');
    try {
      expect(await repairClimber(CLIMBER, 5, fd)).toBe(3);
    } finally {
      closeSync(fd);
    }
    // One batch of 3 under a limit of 5, then an empty one that ends the climber.
    expect(transactions).toHaveBeenCalledTimes(2);
  });

  it('finds the climbers itself and resumes from a climber id', async () => {
    expect(
      await runRepair(parseArgs(['--apply', '--resume-from', CLIMBER, '--limit', '1', '--undo-file', undoPath()])),
    ).toBe(0);

    const after = await readTicks();
    for (const uuid of REPAIRED) {
      expect(after.get(uuid)?.edited_at).not.toBeNull();
    }
  });
});

describe('repair-tick-edited-at undo list', () => {
  it('lists every repaired tick with its old and new edited_at', async () => {
    const path = undoPath();
    await runRepair(parseArgs(['--user', CLIMBER, '--apply', '--undo-file', path]));

    expect(readFileSync(path, 'utf8').split('\n')[0]).toBe(UNDO_HEADER);
    const listed = new Map(readUndoFile(path).map((row) => [row.uuid, row]));
    expect([...listed.keys()].sort()).toEqual([...REPAIRED].sort());
    expect(listed.get(TICKS.aurora)).toMatchObject({ oldEditedAt: null, newEditedAt: SYNCED_EARLY, userId: CLIMBER });
    expect(listed.get(TICKS.both)).toMatchObject({ oldEditedAt: BACKFILL_NOW, newEditedAt: SYNCED_EARLY });
    expect(listed.get(TICKS.kilter)).toMatchObject({ oldEditedAt: null, newEditedAt: SYNCED_LATE });
  });

  it('refuses to start when the list cannot be created, before writing anything', async () => {
    const before = await readTicks();
    const missingDir = join(scratch, 'no-such-dir', 'undo.csv');
    const taken = undoPath();
    closeSync(openSync(taken, 'wx'));

    await expect(runRepair(parseArgs(['--user', CLIMBER, '--apply', '--undo-file', missingDir]))).rejects.toThrow(
      'ENOENT',
    );
    await expect(runRepair(parseArgs(['--user', CLIMBER, '--apply', '--undo-file', taken]))).rejects.toThrow('EEXIST');
    expect(await readTicks()).toEqual(before);
  });

  it('puts the old values back, except on a tick changed since the repair', async () => {
    const before = await readTicks();
    const path = undoPath();
    await runRepair(parseArgs(['--user', CLIMBER, '--apply', '--undo-file', path]));
    // A provider correction after the repair: a content change, so edited_at moves on.
    await db.execute(sql`UPDATE boardsesh_ticks SET comment = 'beta' WHERE uuid = ${TICKS.kilter}`);
    const corrected = (await readTicks()).get(TICKS.kilter);

    expect(await runRepair(parseArgs(['--undo', path]))).toBe(0);
    expect((await readTicks()).get(TICKS.aurora)?.edited_at).toBe(SYNCED_EARLY);

    expect(await runRepair(parseArgs(['--undo', path, '--apply']))).toBe(0);
    const after = await readTicks();
    expect(after.get(TICKS.aurora)).toEqual(before.get(TICKS.aurora));
    expect(after.get(TICKS.both)).toEqual(before.get(TICKS.both));
    expect(after.get(TICKS.kilter)).toEqual(corrected);
  });
});

describe('repair-tick-edited-at parseArgs', () => {
  it('simulates unless --apply is given', () => {
    expect(parseArgs([]).apply).toBe(false);
    expect(parseArgs(['--simulate']).apply).toBe(false);
    expect(parseArgs(['--apply']).apply).toBe(true);
    expect(parseArgs(['--apply']).undoFile).toMatch(/^tick-edited-at-repair-.+\.csv$/);
  });

  it('rejects conflicting and out-of-range options', () => {
    expect(() => parseArgs(['--apply', '--simulate'])).toThrow('mutually exclusive');
    expect(() => parseArgs(['--user', 'a', '--resume-from', 'b'])).toThrow('mutually exclusive');
    expect(() => parseArgs(['--user', 'a', '--limit', '1'])).toThrow('mutually exclusive');
    expect(() => parseArgs(['--batch-size', '0'])).toThrow('--batch-size');
    expect(() => parseArgs(['--batch-size', '5001'])).toThrow('--batch-size');
    expect(() => parseArgs(['--user'])).toThrow('requires a value');
    expect(() => parseArgs(['--force'])).toThrow('Unknown option');
    expect(() => parseArgs(['--undo-file', 'a.csv'])).toThrow('--undo-file');
    expect(() => parseArgs(['--undo', 'a.csv', '--user', 'b'])).toThrow('--undo');
  });
});
