import type { OfflineDatabase, SqlExecutor } from '../database';
import { runGuardedPullWrite } from './pull-write';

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

const opinionInsert = `INSERT INTO board_climb_ratings
  (user_id, board_type, climb_uuid, angle, quality, difficulty, rating_updated_at, difficulty_updated_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (board_type, climb_uuid, angle) DO UPDATE SET
    quality = CASE WHEN excluded.rating_updated_at IS NOT NULL THEN excluded.quality ELSE quality END,
    difficulty = CASE WHEN excluded.difficulty_updated_at IS NOT NULL THEN excluded.difficulty ELSE difficulty END,
    rating_updated_at = COALESCE(excluded.rating_updated_at, rating_updated_at),
    difficulty_updated_at = COALESCE(excluded.difficulty_updated_at, difficulty_updated_at),
    updated_at = excluded.updated_at WHERE user_id = excluded.user_id`;

type TickOpinion = {
  boardType: string;
  climbUuid: string;
  angle: number;
  quality?: number | null;
  difficulty?: number | null;
  qualityEdited?: boolean | null;
  difficultyEdited?: boolean | null;
  opinionAt?: string | null;
};

/** Write inside the tick's transaction, replacing only fields edited in this gesture. */
export async function writeLocalClimbOpinion(db: SqlExecutor, owner: string | null, tick: TickOpinion, now: string) {
  if (!owner || (!tick.qualityEdited && !tick.difficultyEdited)) {
    return;
  }
  const opinionAt = tick.opinionAt ?? now;
  await db.runAsync(opinionInsert, [
    owner,
    tick.boardType,
    tick.climbUuid,
    tick.angle,
    tick.qualityEdited ? (tick.quality ?? null) : null,
    tick.difficultyEdited ? (tick.difficulty ?? null) : null,
    tick.qualityEdited ? opinionAt : null,
    tick.difficultyEdited ? opinionAt : null,
    opinionAt,
  ]);
}
