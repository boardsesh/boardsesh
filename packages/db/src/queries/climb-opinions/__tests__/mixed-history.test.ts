import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import { protectGradeBaseline } from '../../climb-opinion-rollout';
import { rowsOf } from '../../util/rows';
import { backfillClimbOpinions } from '../backfill';
import { withHistory } from './opinion-fixture';

const local = { skip: !process.env.MIGRATION_REPLAY_DB_URL };

void test(
  'a mixed logbook resolves aliases per board without replaying provider grades or uncertain attempt stars',
  local,
  async () => {
    await withHistory(async (tx) => {
      // Use the same retired IDs on both boards. Only MoonBoard follows multiple
      // hops. An edited sibling leaves the independent rating eligible but makes
      // the historical attempt unsafe to restore.
      await tx.execute(sql`CREATE TEMP TABLE routes AS
      SELECT kind, kind || n AS source_id, 'middle-' || kind || n AS middle_id,
        CASE kind WHEN 'chain' THEN 'moon-' || n WHEN 'cycle' THEN NULL ELSE kind || n END AS moon_id,
        'kilter-' || kind || n AS kilter_climb, n % 2 = 0 AS edited
      FROM generate_series(1,500) n CROSS JOIN unnest(ARRAY['missing','self','chain','cycle']) kind`);
      await tx.execute(sql`INSERT INTO board_climb_aliases
      SELECT 'kilter', source_id, kilter_climb FROM routes
      UNION ALL SELECT 'moonboard', source_id, source_id FROM routes WHERE kind='self'
      UNION ALL SELECT 'moonboard', source_id, middle_id FROM routes WHERE kind IN ('chain','cycle')
      UNION ALL SELECT 'moonboard', middle_id, moon_id FROM routes WHERE kind='chain'
      UNION ALL SELECT 'moonboard', middle_id, source_id FROM routes WHERE kind='cycle'`);

      await tx.execute(sql`CREATE TEMP TABLE entries AS
      SELECT source_id, middle_id, kind, edited, status, entry_id,
        uuid_generate_v5(uuid_ns_url(), array_to_json(
          ARRAY['moonboard-logbook','climber','account',entry_id])::text)::text AS uuid
      FROM routes CROSS JOIN unnest(ARRAY['attempt','send']) status
      CROSS JOIN LATERAL (SELECT status || '-' || source_id AS entry_id) entry`);
      await tx.execute(sql`INSERT INTO moonboard_logbook_entries
      SELECT uuid,'climber','account',entry_id FROM entries`);
      await tx.execute(sql`INSERT INTO logbook_changes
      SELECT 'climber',uuid,timestamp '2025-01-04' FROM entries
      UNION ALL SELECT 'climber',uuid,timestamp '2025-01-05' FROM entries WHERE edited AND status='send'`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks(uuid,board_type,climb_uuid,status,origin,difficulty,climbed_at)
      SELECT uuid,'moonboard',CASE WHEN kind='chain' AND status='attempt' THEN middle_id ELSE source_id END,
        status,'moonboard_import',CASE WHEN status='send' THEN 19 END,timestamp '2025-01-03 12:00'
      FROM entries`);
      await tx.execute(sql`INSERT INTO board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,created_at)
      SELECT 'moonboard',source_id,40,'climber',4,timestamp '2025-01-03 12:00' FROM routes`);

      // The Kilter send copied the provider grade. A later native star edit
      // must leave the original grade date and provider identity intact.
      await tx.execute(sql`INSERT INTO board_climb_ratings
      (board_type,climb_uuid,angle,user_id,rating,difficulty_grade_id,kilter_id,created_at,updated_at)
      SELECT 'kilter',source_id,40,'climber',2,24,'rating-' || source_id,'2025-01-01','2025-01-02' FROM routes`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks(uuid,climb_uuid,status,origin,kilter_id,difficulty,climbed_at)
      SELECT 'tick-' || source_id,source_id,'send','kilter_pull','log-' || source_id,24,'2025-01-03' FROM routes`);
      await tx.execute(sql`INSERT INTO boardsesh_ticks(uuid,climb_uuid,quality,climbed_at)
      SELECT 'edit-' || source_id,kilter_climb,5,'2025-01-04' FROM routes WHERE edited`);

      await tx.execute(sql`CREATE UNIQUE INDEX ON boardsesh_ticks(uuid)`);
      await tx.execute(sql`CREATE INDEX ON boardsesh_ticks(user_id,board_type)`);
      await tx.execute(sql`CREATE UNIQUE INDEX ON moonboard_logbook_entries(user_id,account_id,entry_id)`);
      await tx.execute(sql`CREATE INDEX ON moonboard_logbook_entries(tick_uuid)`);
      // Only the user_id prefix of the production change cursor is in this fixture.
      await tx.execute(sql`CREATE INDEX ON logbook_changes(user_id)`);
      await tx.execute(sql`CREATE INDEX ON board_climb_ratings(user_id,board_type,angle,climb_uuid)`);
      await tx.execute(sql`ANALYZE boardsesh_ticks, board_climb_aliases, moonboard_logbook_entries,
      logbook_changes, board_climb_ratings, routes, entries`);
      await protectGradeBaseline(tx);

      const preview = await backfillClimbOpinions(tx, { apply: false });
      assert.equal(preview.keys, 3500);
      assert.equal(preview.historicalStars, 3500);
      assert.equal(preview.historicalGrades, 3500);
      assert.equal(preview.excludedKilterCopies, 2000);
      assert.equal(preview.restoredMoonAttempts, 750);
      assert.equal(preview.changes, 3500);
      assert.deepEqual(await backfillClimbOpinions(tx, { apply: true }), preview);
      const replay = await backfillClimbOpinions(tx, { apply: true });
      assert.equal(replay.changes, 0);
      assert.equal(replay.restoredMoonAttempts, 0);

      const [result] = rowsOf<Record<string, number>>(
        await tx.execute(sql`
      SELECT count(*) FILTER (WHERE m.rating=4 AND m.difficulty=19 AND m.rating_origin='moonboard_import'
          AND m.difficulty_tick_uuid=send.uuid AND m.rating_tick_uuid IS NOT DISTINCT FROM
            CASE WHEN NOT r.edited THEN attempt.uuid END)::int AS moon_votes,
        count(*) FILTER (WHERE r.kind='cycle' AND original.rating_updated_at IS NULL
          AND original.difficulty_updated_at IS NULL)::int AS ignored_cycles,
        count(*) FILTER (WHERE tick.quality IS DISTINCT FROM
          CASE WHEN r.moon_id IS NOT NULL AND NOT r.edited THEN 4 END)::int AS incorrect_copies,
        count(*) FILTER (WHERE k.rating=CASE WHEN r.edited THEN 5 ELSE 2 END
          AND k.difficulty=24 AND k.difficulty_kilter_id='rating-' || r.source_id
          AND k.difficulty_updated_at=timestamptz '2025-01-01 00:00Z')::int AS kilter_votes
      FROM routes r
      JOIN entries attempt ON attempt.source_id=r.source_id AND attempt.status='attempt'
      JOIN entries send ON send.source_id=r.source_id AND send.status='send'
      JOIN boardsesh_ticks tick ON tick.uuid=attempt.uuid
      JOIN board_climb_ratings original ON original.board_type='moonboard' AND original.climb_uuid=r.source_id
      LEFT JOIN board_climb_ratings m ON m.board_type='moonboard' AND m.climb_uuid=r.moon_id
      JOIN board_climb_ratings k ON k.board_type='kilter' AND k.climb_uuid=r.kilter_climb`),
      );
      assert.deepEqual(result, { moon_votes: 1500, ignored_cycles: 500, incorrect_copies: 0, kilter_votes: 2000 });
    });
  },
);
