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
    return { cached: null, pending: null, complete: true };
  }
  const binds = [key.boardType, key.climbUuid, key.angle];
  const row = await db.getFirstAsync<Decisions>(
    `SELECT quality, difficulty, rating_updated_at AS ratingUpdatedAt, difficulty_updated_at AS difficultyUpdatedAt
      FROM board_climb_ratings WHERE board_type = ? AND climb_uuid = ? AND angle = ? AND user_id = ?
        AND ${OPINION_MODE_SQL} IS NOT 'off'`,
    [...binds, viewerId],
  );
  let changes: ClimbOpinion | null = null;
  const pending = await db.getAllAsync<Decisions & { vacatedAngle: number | null; decisionAt: string }>(
    `SELECT json_extract(payload, '$.vacatedAngle') AS vacatedAngle, json_extract(payload,'$.opinionAt') AS decisionAt,
      json_extract(payload, '$.quality') AS quality, json_extract(payload, '$.difficulty') AS difficulty,
      CASE WHEN json_extract(payload, '$.qualityEdited') THEN json_extract(payload, '$.opinionAt') END AS ratingUpdatedAt,
      CASE WHEN json_extract(payload, '$.difficultyEdited') THEN json_extract(payload, '$.opinionAt') END AS difficultyUpdatedAt
      FROM pending_mutations
      WHERE table_name = 'boardsesh_ticks' AND status = 'pending' AND json_valid(payload)
        AND json_extract(payload, '$.boardType') = ? AND json_extract(payload, '$.climbUuid') = ?
        AND (json_extract(payload, '$.angle') = ? OR json_extract(payload, '$.vacatedAngle') = ?)
      ORDER BY id`,
    [...binds, key.angle],
  );
  for (const { vacatedAngle, decisionAt, ...decision } of pending) {
    if (vacatedAngle === key.angle) {
      changes = {
        ...key,
        quality: null,
        difficulty: null,
        ratingUpdatedAt: decisionAt,
        difficultyUpdatedAt: decisionAt,
      };
      continue;
    }
    if (!decision.ratingUpdatedAt && !decision.difficultyUpdatedAt) {
      continue;
    }
    changes = mergeOpinions(
      {
        ...key,
        ...decision,
        quality: decision.ratingUpdatedAt ? decision.quality : null,
        difficulty: decision.difficultyUpdatedAt ? decision.difficulty : null,
      },
      changes,
    );
  }
  if (!(await isLocalDataStampedFor(db, viewerId))) {
    return null;
  }
  return { cached: row ? { ...key, ...row } : null, pending: changes, complete: coverage?.mode === 'read' };
}

export async function readClimbOpinionLocal(db: SqlExecutor, viewerId: string, key: OpinionKey) {
  const state = await readClimbOpinionState(db, viewerId, key);
  return state ? mergeOpinions(state.pending, state.cached) : null;
}
