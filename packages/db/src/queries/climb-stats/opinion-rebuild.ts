import { and, eq, sql } from 'drizzle-orm';
import { boardSharedSyncs } from '../../schema/boards/unified';
import type { JobDatabase } from '../../jobs/types';
import { rowsOf } from '../util/rows';
import { setSerialPlan } from '../util/serial-plan';
import type { LiveCheckpoint } from '../climb-opinions/live-checkpoint';
import type { LiveOpinionPace } from '../climb-opinions/live-pace';
import { retryOpinionBatch } from '../climb-opinions/retry-batch';
import {
  RolloutError,
  CLIMB_OPINION_BASELINE,
  climbOpinionReadsEnabled,
  climbOpinionWritesEnabled,
} from '../climb-opinion-rollout';
import { opinionPage, refreshOpinionStats } from './opinion-stats-update';
import { recomputeClimbStatsBulk, type ClimbStatsKey } from './recompute';

type Snapshot = ClimbStatsKey & {
  grade: number | null;
  stars: number | null;
  sends: number;
  manufacturer: boolean;
  components: string;
};
type Change = {
  board: string;
  angle: number;
  keys: number;
  changedStars: number;
  changedGrades: number;
  newGrades: number;
  lostGrades: number;
  changedSends: number;
  staleSends: number;
  manufacturerChanges: number;
  largestGradeShift: number;
};

type Progress = {
  liveCheckpoint?: LiveCheckpoint<ClimbStatsKey>;
  livePace?: LiveOpinionPace;
  after?: ClimbStatsKey;
  checkpoint?: (key: ClimbStatsKey) => void;
};

async function page(db: JobDatabase, after: ClimbStatsKey | undefined, limit: number) {
  const next = after
    ? sql`WHERE (board_type,climb_uuid,angle) > (${after.boardType},${after.climbUuid},${after.angle})`
    : sql``;
  // Each stream starts at its own index seek. Old tick contributions to
  // remove already have a stats row. New votes can seed missing rows.
  // Keep both LIMITs inside the union to bound the sort even on page one.
  return rowsOf<ClimbStatsKey>(
    await db.execute(sql`
      SELECT board_type AS "boardType", climb_uuid AS "climbUuid", angle FROM (
        (SELECT DISTINCT board_type, climb_uuid, angle FROM board_climb_ratings
         ${next} ORDER BY 1,2,3 LIMIT ${limit})
        UNION
        (SELECT board_type, climb_uuid, angle FROM board_climb_stats
         ${next} ORDER BY 1,2,3 LIMIT ${limit})
      ) batch ORDER BY 1,2,3 LIMIT ${limit}`),
  );
}

async function snapshot(tx: Pick<JobDatabase, 'execute'>, keys: ClimbStatsKey[]) {
  return rowsOf<Snapshot>(
    await tx.execute(sql`
      SELECT k.*, s.display_difficulty AS grade, s.quality_average AS stars,
        COALESCE(s.ascensionist_count,0)::int AS sends,
        jsonb_build_array(s.boardsesh_quality_sum,s.boardsesh_quality_count,
          s.boardsesh_difficulty_sum,s.boardsesh_difficulty_count,s.difficulty_average,
          s.tick_graded_at IS NOT NULL,s.quality_normalized)::text AS components,
        (c.user_id IS NULL AND s.tick_graded_at IS NULL AND s.display_difficulty IS NOT NULL
          AND k."boardType" <> 'spray') AS manufacturer
      FROM jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) AS k("boardType" text,"climbUuid" text,angle integer)
      LEFT JOIN board_climbs c ON c.uuid=k."climbUuid" AND c.board_type=k."boardType"
      LEFT JOIN board_climb_stats s ON (s.board_type,s.climb_uuid,s.angle)=(k."boardType",k."climbUuid",k.angle)
      ORDER BY 1,2,3`),
  );
}

// Let both calculations start from the same seed. Running them in sequence
// could permanently replace a setter's spray grade during a preview of the
// opposite mode. Roll the reference calculation back to a savepoint first.
async function rolledBack<Result>(db: JobDatabase, run: (tx: JobDatabase) => Promise<Result>): Promise<Result> {
  const rollback = new Error('Roll back stats calculation');
  let result: Result;
  try {
    await db.transaction(async (tx) => {
      result = await run(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) {
      throw error;
    }
    return result!;
  }
  throw new Error('Expected stats calculation to roll back.');
}

async function compareBatch(tx: JobDatabase, keys: ClimbStatsKey[], read: boolean) {
  const stored = await snapshot(tx, keys);
  const reference = await rolledBack(tx, async (savepoint) => {
    await recomputeClimbStatsBulk(savepoint, keys, !read);
    return snapshot(savepoint, keys);
  });
  await recomputeClimbStatsBulk(tx, keys, read);
  const target = await snapshot(tx, keys);
  return target.map((row, index) => ({ row, old: reference[index], stored: stored[index] }));
}

type Batch = Awaited<ReturnType<typeof compareBatch>>;

function report(totals: Map<string, Change>, batch: Batch) {
  for (const { row, old, stored } of batch) {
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
      staleSends: 0,
      manufacturerChanges: 0,
      largestGradeShift: 0,
    };
    count.keys++;
    if (stored.sends !== old.sends) {
      count.staleSends++;
    }
    if (old.sends !== row.sends) {
      count.changedSends++;
    }
    if (old.stars !== row.stars) {
      count.changedStars++;
    }
    if (stored.manufacturer && stored.grade !== row.grade) {
      count.manufacturerChanges++;
    }
    if (old.grade !== row.grade) {
      count.changedGrades++;
      if (old.grade === null) {
        count.newGrades++;
      } else if (row.grade === null) {
        count.lostGrades++;
      } else {
        count.largestGradeShift = Math.max(count.largestGradeShift, Math.abs(old.grade - row.grade));
      }
    }
    totals.set(key, count);
  }
}

async function runBatch(
  db: JobDatabase,
  keys: ClimbStatsKey[],
  read: boolean,
  apply: boolean,
  progress: Progress,
  after?: ClimbStatsKey,
) {
  return retryOpinionBatch(progress.livePace, () =>
    db.transaction(
      async (tx) => {
        await setSerialPlan(tx);
        if (read && apply && progress.liveCheckpoint) {
          await refreshOpinionStats(tx, keys);
          await progress.liveCheckpoint.save(tx, after, keys[keys.length - 1]);
          return [];
        }
        if (!apply) {
          const comparison = await rolledBack(tx, (preview) => compareBatch(preview, keys, read));
          if (read) {
            // Prove parity on the private rehearsal copy, outside the live time budget.
            const projected = await rolledBack(tx, async (preview) => {
              await refreshOpinionStats(preview, keys);
              return snapshot(preview, keys);
            });
            if (
              comparison.some(
                ({ row }, i) =>
                  row.grade !== projected[i].grade ||
                  row.stars !== projected[i].stars ||
                  row.components !== projected[i].components,
              )
            ) {
              throw new RolloutError('Opinion-only repair differs from full recompute. Stop and investigate.');
            }
          }
          return comparison;
        }
        const batch = await compareBatch(tx, keys, read);
        if (
          batch.some(
            ({ row, old, stored }) => old.sends !== row.sends || (stored.manufacturer && stored.grade !== row.grade),
          )
        ) {
          throw new RolloutError(
            'Unexpected send count or manufacturer grade change. Batch rolled back. Stop and investigate.',
          );
        }
        await progress.liveCheckpoint?.save(tx, after, keys[keys.length - 1]);
        return batch;
      },
      { isolationLevel: 'repeatable read' },
    ),
  );
}

export async function rebuildOpinionStats(db: JobDatabase, apply = false, progress: Progress = {}) {
  const read = climbOpinionReadsEnabled();
  const [baseline] = await db
    .select({ metadata: boardSharedSyncs.metadata })
    .from(boardSharedSyncs)
    .where(
      and(
        eq(boardSharedSyncs.boardType, CLIMB_OPINION_BASELINE.boardType),
        eq(boardSharedSyncs.tableName, CLIMB_OPINION_BASELINE.tableName),
      ),
    );
  if (!climbOpinionWritesEnabled() || !baseline) {
    throw new Error('Prepare the opinion rollout and select read or write mode first.');
  }
  if (apply && !progress.liveCheckpoint && baseline.metadata?.liveProgress !== undefined) {
    throw new RolloutError('Resume the protected checkpoint through the live rollout workflow.');
  }
  // The repair cursor follows climbs, whereas backfill progresses by account.
  // A batch committed early would skip votes filled in later, even on resume.
  if (apply && read && baseline.metadata?.historyLoaded !== true) {
    throw new Error('Finish the climb opinion backfill before applying read-mode stats.');
  }
  if (apply && read && baseline.metadata?.liveCutover === true && baseline.metadata.historyVerified !== true) {
    throw new RolloutError('Finish the live replay before applying read-mode stats.');
  }
  const totals = new Map<string, Change>();
  const checkpoint = apply ? progress.liveCheckpoint : undefined;
  let after = checkpoint ? checkpoint.after : progress.after;
  for (;;) {
    const keys =
      read && checkpoint ? await opinionPage(db, after) : await page(db, after, progress.livePace ? 250 : 500);
    progress.livePace?.check();
    if (!keys.length) {
      await checkpoint?.finish(db, after);
      break;
    }
    // A serialization failure at COMMIT must not advance the cursor or double count.
    const batch = await runBatch(db, keys, read, apply, progress, after);
    report(totals, batch);
    after = keys[keys.length - 1];
    if (apply) {
      progress.checkpoint?.(after);
      await progress.livePace?.afterCommit();
    }
  }
  return [...totals.values()];
}
