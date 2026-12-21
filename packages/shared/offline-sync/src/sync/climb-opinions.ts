import type { OfflineDatabase, SqlExecutor } from '../database';
import { buildMultiRowInsertSql, runGuardedPullWrite } from './pull-write';
import { TABLE_CONFIGS } from './table-config';

const modeKey = 'checkpoint:climb-opinions-mode';
// Absent until the first complete pull. Only an enabled, complete mirror
// knows that the absence of a row is itself an answer.
export const OPINION_MODE_SQL = `(SELECT value FROM sync_meta WHERE key = '${modeKey}')`;

export async function markOpinionCoverage(db: OfflineDatabase, enabled: boolean, canWrite: () => boolean) {
  const mode = enabled ? 'read' : 'off';
  const current = await db.getFirstAsync<{ mode: string | null }>('SELECT value AS mode FROM sync_meta WHERE key = ?', [
    modeKey,
  ]);
  if (current?.mode === mode) {
    return false;
  }
  return runGuardedPullWrite(db, { site: 'opinion-coverage', canWrite }, async (transaction) => {
    await transaction.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [modeKey, mode]);
  });
}

type SyncedClimbOpinion = {
  boardType: string;
  climbUuid: string;
  angle: number;
  quality: number | null;
  difficulty: number | null;
  ratingUpdatedAt: string | null;
  difficultyUpdatedAt: string | null;
  updatedAt?: string | null;
};

const upsertOpinion = buildMultiRowInsertSql('board_climb_ratings', TABLE_CONFIGS.board_climb_ratings.localColumns, 1);

/** Use the same revision guard on targeted responses and pull pages. */
export async function writeSyncedClimbOpinion(db: SqlExecutor, owner: string, opinion: SyncedClimbOpinion) {
  const values = [
    owner,
    opinion.boardType,
    opinion.climbUuid,
    opinion.angle,
    opinion.quality,
    opinion.difficulty,
    opinion.ratingUpdatedAt,
    opinion.difficultyUpdatedAt,
  ];
  if (opinion.updatedAt !== undefined) {
    await db.runAsync(upsertOpinion, [...values, opinion.updatedAt]);
    return;
  }
  // A legacy API has no row revision. Only field decision clocks are
  // available during rollback. Never use the device clock as a version.
  await db.runAsync(
    `INSERT INTO board_climb_ratings
      (user_id, board_type, climb_uuid, angle, quality, difficulty, rating_updated_at, difficulty_updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (board_type, climb_uuid, angle) DO UPDATE SET
        (quality, rating_updated_at) = (
          SELECT quality, rating_updated_at WHERE julianday(rating_updated_at) > julianday(excluded.rating_updated_at)
          UNION ALL SELECT excluded.quality, excluded.rating_updated_at LIMIT 1),
        (difficulty, difficulty_updated_at) = (
          SELECT difficulty, difficulty_updated_at WHERE julianday(difficulty_updated_at) > julianday(excluded.difficulty_updated_at)
          UNION ALL SELECT excluded.difficulty, excluded.difficulty_updated_at LIMIT 1),
        updated_at = NULL
      WHERE user_id = excluded.user_id`,
    values,
  );
}
