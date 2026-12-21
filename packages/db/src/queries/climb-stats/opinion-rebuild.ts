import { sql } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { rowsOf } from '../util/rows';
import { setSerialPlan } from '../util/serial-plan';
import { climbOpinionWritesEnabled, gradeBaselineProtected } from '../climb-opinion-rollout';
import { recomputeClimbStatsBulk, type ClimbStatsKey } from './recompute';

type Snapshot = ClimbStatsKey & { grade: number | null; stars: number | null; sends: number; manufacturer: boolean };
type Change = {
  board: string;
  angle: number;
  keys: number;
  changedStars: number;
  changedGrades: number;
  newGrades: number;
  lostGrades: number;
  changedSends: number;
  manufacturerChanges: number;
  largestGradeShift: number;
};

async function page(db: JobDatabase, after?: ClimbStatsKey) {
  const next = after
    ? sql`AND (board_type,climb_uuid,angle) > (${after.boardType},${after.climbUuid},${after.angle})`
    : sql``;
  // Include withdrawn votes, and keys with legacy tick-only grades to remove.
  // Limit each ordered stream before deduplicating their union.
  return rowsOf<ClimbStatsKey>(
    await db.execute(sql`
   SELECT board_type AS "boardType",climb_uuid AS "climbUuid",angle FROM (
    (SELECT DISTINCT board_type,climb_uuid,angle FROM board_climb_ratings
     WHERE TRUE ${next} ORDER BY 1,2,3 LIMIT 500)
    UNION
    (SELECT DISTINCT board_type,climb_uuid,angle FROM boardsesh_ticks
     WHERE (quality IS NOT NULL OR difficulty IS NOT NULL) ${next} ORDER BY 1,2,3 LIMIT 500)
   ) batch ORDER BY 1,2,3 LIMIT 500`),
  );
}

async function snapshot(tx: Pick<JobDatabase, 'execute'>, keys: ClimbStatsKey[]) {
  return rowsOf<Snapshot>(
    await tx.execute(sql`
 SELECT k.*,s.display_difficulty AS grade,s.quality_average AS stars,
   COALESCE(s.ascensionist_count,0)::int AS sends,
   (c.user_id IS NULL AND s.tick_graded_at IS NULL AND s.display_difficulty IS NOT NULL AND k."boardType"<>'spray') AS manufacturer
 FROM jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) AS k("boardType" text,"climbUuid" text,angle integer)
 LEFT JOIN board_climbs c ON c.uuid=k."climbUuid" AND c.board_type=k."boardType"
 LEFT JOIN board_climb_stats s ON (s.board_type,s.climb_uuid,s.angle)=(k."boardType",k."climbUuid",k.angle)
 ORDER BY 1,2,3`),
  );
}

export async function rebuildOpinionStats(db: JobDatabase, apply = false) {
  if (!climbOpinionWritesEnabled() || !(await gradeBaselineProtected(db))) {
    throw new Error('Prepare the opinion rollout and select read or write mode first.');
  }
  const totals = new Map<string, Change>();
  const preview = new Error('roll back preview');
  let after: ClimbStatsKey | undefined;
  for (;;) {
    const keys = await page(db, after);
    if (!keys.length) {
      break;
    }
    try {
      await db.transaction(
        async (tx) => {
          await setSerialPlan(tx);
          const before = await snapshot(tx, keys);
          await recomputeClimbStatsBulk(tx, keys);
          const result = await snapshot(tx, keys);
          for (const [index, row] of result.entries()) {
            const old = before[index];
            const key = JSON.stringify([row.boardType, row.angle]);
            const count = totals.get(key) ?? {
              board: row.boardType,
              angle: row.angle,
              keys: 0,
              changedStars: 0,
              changedGrades: 0,
              newGrades: 0,
              lostGrades: 0,
              changedSends: 0,
              manufacturerChanges: 0,
              largestGradeShift: 0,
            };
            count.keys++;
            if (old.stars !== row.stars) {
              count.changedStars++;
            }
            if (old.sends !== row.sends) {
              count.changedSends++;
            }
            if (old.grade !== row.grade) {
              count.changedGrades++;
              if (old.manufacturer) {
                count.manufacturerChanges++;
              }
              if (old.grade === null) {
                count.newGrades++;
              } else if (row.grade === null) {
                count.lostGrades++;
              } else {
                count.largestGradeShift = Math.max(count.largestGradeShift, Math.abs(old.grade - row.grade));
              }
            }
            if (apply && (count.manufacturerChanges || count.changedSends)) {
              throw new Error('Unexpected send count or manufacturer grade change. This batch was rolled back.');
            }
            totals.set(key, count);
          }
          if (!apply) {
            throw preview;
          }
        },
        { isolationLevel: 'repeatable read' },
      );
    } catch (error) {
      if (error !== preview) {
        throw error;
      }
    }
    after = keys.at(-1);
  }
  return [...totals.values()];
}
