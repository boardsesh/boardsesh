import { describe, it, expect, beforeEach } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { db } from '../db/client';

// Migration 0146's trigger WHEN guards: internal-only and no-op UPDATEs must
// not advance the sync cursors (updated_at / sync_seq), or every kilter-sync
// bookkeeping pass and catalog re-upsert re-ships unchanged rows to every
// offline client. Runs against the real test Postgres with migrations applied.

const USER_ID = 'trigger-guard-user';

type SyncFields = { updated_at: string; sync_seq: number };
type StatsSyncFields = SyncFields & {
  upstream_synced_at: string | null;
  upstream_ascensionist_count: string | null;
  boardsesh_ascensionist_count: string | null;
  upstream_quality_average: number | null;
  boardsesh_quality_sum: number | null;
  boardsesh_quality_count: string | null;
  quality_normalized: boolean;
};

async function insertUser(id: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${id}, ${id + '@test.com'}, ${'Test ' + id}, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
}

beforeEach(async () => {
  await db.execute(sql`
    TRUNCATE TABLE sync_deletions, boardsesh_ticks, board_climbs, board_climb_stats
    RESTART IDENTITY CASCADE
  `);
  await insertUser(USER_ID);
});

describe('board_climbs sync-field trigger guard', () => {
  const climbUuid = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';

  async function syncFields(): Promise<SyncFields> {
    const rows = (await db.execute(sql`
      SELECT updated_at::text AS updated_at, sync_seq FROM board_climbs WHERE uuid = ${climbUuid}
    `)) as unknown as SyncFields[];
    return rows[0];
  }

  beforeEach(async () => {
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, name)
      VALUES (${climbUuid}, 'kilter', 1, 'Guard Fixture')
    `);
  });

  it('does not bump the cursor on an internal-only write (synced / sync_error)', async () => {
    const before = await syncFields();

    await db.execute(sql`
      UPDATE board_climbs SET synced = false, sync_error = 'aurora 500' WHERE uuid = ${climbUuid}
    `);

    const after = await syncFields();
    expect(after.updated_at).toBe(before.updated_at);
    expect(Number(after.sync_seq)).toBe(Number(before.sync_seq));
  });

  it('does not bump the cursor on a no-op rewrite of client-visible columns', async () => {
    const before = await syncFields();

    await db.execute(sql`
      UPDATE board_climbs SET name = 'Guard Fixture', layout_id = 1 WHERE uuid = ${climbUuid}
    `);

    const after = await syncFields();
    expect(after.updated_at).toBe(before.updated_at);
    expect(Number(after.sync_seq)).toBe(Number(before.sync_seq));
  });

  it('bumps the cursor when a client-visible column changes', async () => {
    const before = await syncFields();

    await db.execute(sql`
      UPDATE board_climbs SET name = 'Renamed Fixture' WHERE uuid = ${climbUuid}
    `);

    const after = await syncFields();
    expect(after.updated_at).not.toBe(before.updated_at);
    expect(Number(after.sync_seq)).toBeGreaterThan(Number(before.sync_seq));
  });
});

describe('board_climb_stats sync-field trigger guard', () => {
  const climbUuid = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';

  async function syncFields(): Promise<StatsSyncFields> {
    const rows = (await db.execute(sql`
      SELECT updated_at::text AS updated_at, sync_seq,
        upstream_synced_at::text AS upstream_synced_at,
        upstream_ascensionist_count::text AS upstream_ascensionist_count,
        boardsesh_ascensionist_count::text AS boardsesh_ascensionist_count,
        upstream_quality_average,
        boardsesh_quality_sum,
        boardsesh_quality_count::text AS boardsesh_quality_count,
        quality_normalized
      FROM board_climb_stats
      WHERE board_type = 'kilter' AND climb_uuid = ${climbUuid} AND angle = 40
    `)) as unknown as StatsSyncFields[];
    return rows[0];
  }

  beforeEach(async () => {
    await db.execute(sql`
      INSERT INTO board_climb_stats (board_type, climb_uuid, angle, ascensionist_count, quality_average)
      VALUES ('kilter', ${climbUuid}, 40, 5, 3.5)
    `);
  });

  it('does not bump the cursor when the catalog upsert rewrites identical values', async () => {
    const before = await syncFields();

    // Mirrors the kilter catalog sync's whole-table rewrite: same values in the
    // SET list. Without the guard this re-shipped ~the entire stats table.
    await db.execute(sql`
      UPDATE board_climb_stats SET ascensionist_count = 5, quality_average = 3.5
      WHERE board_type = 'kilter' AND climb_uuid = ${climbUuid} AND angle = 40
    `);

    const after = await syncFields();
    expect(after.updated_at).toBe(before.updated_at);
    expect(Number(after.sync_seq)).toBe(Number(before.sync_seq));
  });

  it('does not bump the cursor when only upstream sync provenance changes', async () => {
    const before = await syncFields();

    // Every Aurora/Kilter catalog pass refreshes this server-only timestamp,
    // even when none of the stats shipped to a device changed.
    await db.execute(sql`
      UPDATE board_climb_stats SET upstream_synced_at = '2026-08-15T12:00:00Z'
      WHERE board_type = 'kilter' AND climb_uuid = ${climbUuid} AND angle = 40
    `);

    const after = await syncFields();
    expect(after.upstream_synced_at).not.toBe(before.upstream_synced_at);
    expect(after.updated_at).toBe(before.updated_at);
    expect(Number(after.sync_seq)).toBe(Number(before.sync_seq));
  });

  it('does not bump the cursor when only server-side aggregate components change', async () => {
    const before = await syncFields();

    // These columns explain how the materialized values were derived, but
    // syncClimbStats ships only ascensionist_count / quality_average.
    await db.execute(sql`
      UPDATE board_climb_stats SET
        upstream_ascensionist_count = 5,
        boardsesh_ascensionist_count = 0,
        upstream_quality_average = 3.5,
        boardsesh_quality_sum = 0,
        boardsesh_quality_count = 0,
        boardsesh_difficulty_sum = 42,
        boardsesh_difficulty_count = 2,
        quality_normalized = true
      WHERE board_type = 'kilter' AND climb_uuid = ${climbUuid} AND angle = 40
    `);

    const after = await syncFields();
    expect(after.upstream_ascensionist_count).toBe('5');
    expect(after.boardsesh_ascensionist_count).toBe('0');
    expect(after.upstream_quality_average).toBe(3.5);
    expect(after.boardsesh_quality_sum).toBe(0);
    expect(after.boardsesh_quality_count).toBe('0');
    expect(after.quality_normalized).toBe(true);
    expect(after.updated_at).toBe(before.updated_at);
    expect(Number(after.sync_seq)).toBe(Number(before.sync_seq));
  });

  it('bumps the cursor when a stat actually changes', async () => {
    const before = await syncFields();

    await db.execute(sql`
      UPDATE board_climb_stats SET ascensionist_count = 6
      WHERE board_type = 'kilter' AND climb_uuid = ${climbUuid} AND angle = 40
    `);

    const after = await syncFields();
    expect(after.updated_at).not.toBe(before.updated_at);
    expect(Number(after.sync_seq)).toBeGreaterThan(Number(before.sync_seq));
  });
});

describe('boardsesh_ticks updated_at trigger guard', () => {
  const tickUuid = 'cccccccc-3333-4333-8333-cccccccccccc';

  async function updatedAt(): Promise<string> {
    const rows = (await db.execute(sql`
      SELECT updated_at::text AS updated_at FROM boardsesh_ticks WHERE uuid = ${tickUuid}
    `)) as unknown as Array<{ updated_at: string }>;
    return rows[0].updated_at;
  }

  beforeEach(async () => {
    await db.execute(sql`
      INSERT INTO boardsesh_ticks
        (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, updated_at)
      VALUES
        (${tickUuid}, ${USER_ID}, 'kilter', 'guard-climb', 40, 'send',
         '2026-05-01T10:00:00Z', '2026-05-01T10:00:00Z')
    `);
  });

  it('does not bump updated_at on a bookkeeping-only write (aurora_*/kilter_*)', async () => {
    const before = await updatedAt();

    await db.execute(sql`
      UPDATE boardsesh_ticks
      SET aurora_synced_at = now(), aurora_sync_error = NULL, kilter_id = 12345
      WHERE uuid = ${tickUuid}
    `);

    const after = await updatedAt();
    expect(after).toBe(before);
  });

  it('bumps updated_at when a content column changes and the writer forgets to set it', async () => {
    const before = await updatedAt();

    // No updated_at in the SET list — the safety net the trigger exists for:
    // without it this row's cursor position never moves and clients skip it.
    await db.execute(sql`
      UPDATE boardsesh_ticks SET comment = 'forgot the timestamp' WHERE uuid = ${tickUuid}
    `);

    const after = await updatedAt();
    expect(after).not.toBe(before);
    expect(new Date(after).getTime()).toBeGreaterThan(new Date(before).getTime());
  });
});

// Migration 0374: edited_at records content changes only, so a session regroup
// (which must still move the updated_at cursor) never reads as a climber's edit
// to the Aurora/Kilter edit guards.
describe('boardsesh_ticks edited_at trigger', () => {
  const tickUuid = 'dddddddd-4444-4444-8444-dddddddddddd';
  const sessionId = 'edited-at-trigger-session';

  async function timestamps(): Promise<{ updated_at: string; edited_at: string | null }> {
    const rows = (await db.execute(sql`
      SELECT updated_at::text AS updated_at, edited_at::text AS edited_at
      FROM boardsesh_ticks WHERE uuid = ${tickUuid}
    `)) as unknown as Array<{ updated_at: string; edited_at: string | null }>;
    return rows[0];
  }

  beforeEach(async () => {
    await db.execute(sql`
      INSERT INTO boardsesh_ticks
        (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, updated_at)
      VALUES
        (${tickUuid}, ${USER_ID}, 'kilter', 'edited-climb', 40, 'send',
         '2026-05-01T10:00:00Z', '2026-05-01T10:00:00Z')
    `);
  });

  it('leaves edited_at NULL on insert and on bookkeeping-only or hand-written edited_at updates', async () => {
    expect((await timestamps()).edited_at).toBeNull();

    await db.execute(sql`
      UPDATE boardsesh_ticks
      SET kilter_synced_at = now(), updated_at = now(), edited_at = '2030-01-01T00:00:00Z'
      WHERE uuid = ${tickUuid}
    `);

    expect((await timestamps()).edited_at).toBeNull();
  });

  it('stamps edited_at with the same instant as updated_at on a content change', async () => {
    await db.execute(sql`UPDATE boardsesh_ticks SET comment = 'new beta' WHERE uuid = ${tickUuid}`);

    const after = await timestamps();
    expect(after.edited_at).toBe(after.updated_at);
    expect(after.updated_at).not.toBe('2026-05-01 10:00:00');
  });

  it('moves updated_at but carries the pre-bump time into edited_at on a session-only change', async () => {
    await db.execute(sql`UPDATE boardsesh_ticks SET session_id = ${sessionId} WHERE uuid = ${tickUuid}`);

    const after = await timestamps();
    expect(after.updated_at).not.toBe('2026-05-01 10:00:00');
    expect(after.edited_at).toBe('2026-05-01 10:00:00');
  });

  it('keeps the last edit time through a later session change', async () => {
    await db.execute(sql`UPDATE boardsesh_ticks SET comment = 'new beta' WHERE uuid = ${tickUuid}`);
    const edited = await timestamps();
    expect(edited.edited_at).not.toBeNull();

    await db.execute(sql`UPDATE boardsesh_ticks SET session_id = ${sessionId} WHERE uuid = ${tickUuid}`);
    // The session row's ON DELETE SET NULL is a session-only change too.
    await db.execute(sql`UPDATE boardsesh_ticks SET session_id = NULL WHERE uuid = ${tickUuid}`);

    expect((await timestamps()).edited_at).toBe(edited.edited_at);
  });
});

// The repair escape hatch from 0374: a reviewed script sets edited_at on the
// rows a pre-0374 regroup froze. That write must stick, and must not re-ship
// the tick to phones (updated_at) or to partner apps (logbook_changes).
describe('boardsesh_ticks edited_at repair write', () => {
  const tickUuid = 'eeeeeeee-5555-4555-8555-eeeeeeeeeeee';

  async function state(): Promise<{ updated_at: string; edited_at: string | null; changes: number }> {
    const rows = (await db.execute(sql`
      SELECT t.updated_at::text AS updated_at, t.edited_at::text AS edited_at,
             (SELECT count(*)::int FROM logbook_changes WHERE tick_uuid = ${tickUuid}) AS changes
      FROM boardsesh_ticks t WHERE t.uuid = ${tickUuid}
    `)) as unknown as Array<{ updated_at: string; edited_at: string | null; changes: number }>;
    return rows[0];
  }

  beforeEach(async () => {
    await db.execute(sql`DELETE FROM logbook_changes WHERE tick_uuid = ${tickUuid}`);
    await db.execute(sql`
      INSERT INTO boardsesh_ticks
        (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, updated_at)
      VALUES
        (${tickUuid}, ${USER_ID}, 'kilter', 'repair-climb', 40, 'send',
         '2026-05-01T10:00:00Z', '2026-05-01T10:00:00Z')
    `);
  });

  it('keeps a written edited_at, leaves updated_at and writes no logbook change', async () => {
    const before = await state();

    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL boardsesh.tick_edited_at_repair = 'on'`);
      await tx.execute(sql`UPDATE boardsesh_ticks SET edited_at = '2026-04-01T09:00:00Z' WHERE uuid = ${tickUuid}`);
    });

    const after = await state();
    expect(after.edited_at).toBe('2026-04-01 09:00:00');
    expect(after.updated_at).toBe(before.updated_at);
    expect(after.changes).toBe(before.changes);

    // Control: the change feed is live, so the unchanged count above means something.
    await db.execute(sql`UPDATE boardsesh_ticks SET comment = 'beta' WHERE uuid = ${tickUuid}`);
    expect((await state()).changes).toBeGreaterThan(before.changes);
  });

  it('does not stick outside a repair transaction', async () => {
    await db.execute(sql`UPDATE boardsesh_ticks SET edited_at = '2026-04-01T09:00:00Z' WHERE uuid = ${tickUuid}`);

    const after = await state();
    expect(after.edited_at).toBeNull();
    expect(after.updated_at).toBe('2026-05-01 10:00:00');
  });
});
