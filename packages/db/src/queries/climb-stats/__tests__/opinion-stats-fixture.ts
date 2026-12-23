import { sql } from 'drizzle-orm';
import type { JobDatabase } from '../../../jobs/types';
import { protectGradeBaseline, recordGradeGuardSeen } from '../../climb-opinion-rollout';
import { inOpinionFixture } from '../../climb-opinions/__tests__/opinion-fixture';
import { backfillClimbOpinions } from '../../climb-opinions/backfill';

export const statsColumns = sql`(
        board_type text, climb_uuid text, angle int, ascensionist_count bigint DEFAULT 0,
        upstream_ascensionist_count bigint DEFAULT 0, boardsesh_ascensionist_count bigint DEFAULT 0,
        upstream_synced_at timestamp, quality_normalized boolean, quality_average float8, upstream_quality_average float8,
        boardsesh_difficulty_count bigint, boardsesh_difficulty_sum float8,
        boardsesh_quality_count bigint, boardsesh_quality_sum float8, difficulty_average float8, display_difficulty float8,
        tick_graded_at timestamp, fa_username text, fa_at timestamp, PRIMARY KEY(board_type,climb_uuid,angle))`;

export async function withStats(check: (tx: JobDatabase) => Promise<void>, sharedSchema?: string) {
  const oldMode = process.env.BOARDSESH_CLIMB_OPINIONS;
  try {
    process.env.BOARDSESH_CLIMB_OPINIONS = 'read';
    await inOpinionFixture(async (tx) => {
      await tx.execute(sql`CREATE TEMP TABLE board_shared_syncs (
        board_type text, table_name text, last_synchronized_at text, metadata jsonb, PRIMARY KEY(board_type,table_name))`);
      await recordGradeGuardSeen(tx);
      await protectGradeBaseline(tx);
      await tx.execute(
        sql`CREATE TEMP TABLE board_climbs (board_type text,uuid text,user_id text,PRIMARY KEY(board_type,uuid))`,
      );
      await tx.execute(sql`CREATE TEMP TABLE users(id text,name text)`);
      // An empty history pass still records the real completion marker.
      await backfillClimbOpinions(tx, { apply: true });
      await tx.execute(sql`CREATE TEMP TABLE user_profiles(user_id text,display_name text)`);
      await tx.execute(
        sql`CREATE TEMP TABLE climb_community_status(board_type text,climb_uuid text,angle int,community_grade text)`,
      );
      await tx.execute(
        sql`CREATE TEMP TABLE board_difficulty_grades(board_type text,difficulty int,boulder_name text)`,
      );
      if (sharedSchema) {
        await tx.execute(sql`SET LOCAL search_path TO ${sql.identifier(sharedSchema)}`);
      } else {
        await tx.execute(sql`CREATE TEMP TABLE board_climb_stats ${statsColumns}`);
      }
      await check(tx);
    });
  } finally {
    if (oldMode === undefined) {
      delete process.env.BOARDSESH_CLIMB_OPINIONS;
    } else {
      process.env.BOARDSESH_CLIMB_OPINIONS = oldMode;
    }
  }
}
