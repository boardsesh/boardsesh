import type { ClimbOpinion } from '@boardsesh/shared-schema';
import { isLocalDataStampedFor, OPINION_MODE_SQL, type SqlExecutor } from '@boardsesh/offline-sync';

type OpinionKey = Pick<ClimbOpinion, 'boardType' | 'climbUuid' | 'angle'>;
type Decisions = Omit<ClimbOpinion, keyof OpinionKey>;

// Server answers outrank a cached device timestamp. Only the outbox can
// overlay a decision, including an explicitly cleared field, on a fresh answer.
export function mergeOpinions(pending: ClimbOpinion | null, base: ClimbOpinion | null): ClimbOpinion | null {
  if (!pending || !base) {
    return pending ?? base;
  }
  const stars = pending.ratingUpdatedAt ? pending : base;
  const grade = pending.difficultyUpdatedAt ? pending : base;
  return {
    ...base,
    quality: stars.quality,
    ratingUpdatedAt: stars.ratingUpdatedAt,
    difficulty: grade.difficulty,
    difficultyUpdatedAt: grade.difficultyUpdatedAt,
  };
}

export async function readClimbOpinionState(db: SqlExecutor, viewerId: string, key: OpinionKey) {
  if (!(await isLocalDataStampedFor(db, viewerId))) {
    return null;
  }
  const coverage = await db.getFirstAsync<{ mode: string | null }>(`SELECT ${OPINION_MODE_SQL} AS mode`);
  if (coverage?.mode === 'off') {
    return { cached: null, pending: null, complete: true, disabled: true };
  }
  const binds = [key.boardType, key.climbUuid, key.angle];
  const row = await db.getFirstAsync<Decisions>(
    `SELECT quality, difficulty, rating_updated_at AS ratingUpdatedAt, difficulty_updated_at AS difficultyUpdatedAt
      FROM board_climb_ratings WHERE board_type = ? AND climb_uuid = ? AND angle = ? AND user_id = ?
        AND ${OPINION_MODE_SQL} IS NOT 'off'`,
    [...binds, viewerId],
  );
  const pending = await db.getFirstAsync<Decisions>(
    `SELECT quality, difficulty, rating_updated_at AS ratingUpdatedAt, difficulty_updated_at AS difficultyUpdatedAt
      FROM pending_climb_opinions WHERE board_type = ? AND climb_uuid = ? AND angle = ? AND user_id = ?`,
    [...binds, viewerId],
  );
  // Before the first pull, a pending stars edit alone cannot answer whether
  // the climber has a grade. Merging onto a known base resolves that gap.
  const changes = pending
    ? { ...key, ...pending, ...(!coverage?.mode && !pending.difficultyUpdatedAt ? { partial: true as const } : {}) }
    : null;
  if (!(await isLocalDataStampedFor(db, viewerId))) {
    return null;
  }
  return { cached: row ? { ...key, ...row } : null, pending: changes, complete: coverage?.mode === 'read' };
}

export async function readClimbOpinionLocal(db: SqlExecutor, viewerId: string, key: OpinionKey) {
  const state = await readClimbOpinionState(db, viewerId, key);
  return state ? mergeOpinions(state.pending, state.cached) : null;
}
