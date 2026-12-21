import { sql, notInArray } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { rowsFromResult } from '@boardsesh/db/client';
import { boardseshTicks, type BoardseshTick } from '@boardsesh/db/schema';
import {
  climbOpinionWritesEnabled,
  climbOpinionReadsEnabled,
  markClimbStatsRecomputePending,
  pinnedCommunityGradeSql,
  findCanonicalClimbUuid,
  upsertClimbOpinion,
  withdrawClimbOpinionIfNoTicks,
} from '@boardsesh/db/queries';
import type { TickOpinionIntent } from '@boardsesh/shared-schema';
import type { db } from '../../../db/client';
import { parseClimbedAt } from '@boardsesh/db/queries/sessions/inferred';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type TickKey = Pick<BoardseshTick, 'userId' | 'boardType' | 'climbUuid' | 'angle'>;
type OpinionInput = TickOpinionIntent & { opinionAngle?: number } & Pick<
    Partial<BoardseshTick>,
    'quality' | 'difficulty'
  >;

/**
 * Keep the tick's own historical values separate from the current vote. A
 * blank on a legacy client (including a one-tap workout) is ambiguous. An old
 * logbook editor also resends unchanged fields when only the note changed.
 */
function changedField(
  edited: boolean | undefined,
  submitted: number | null | undefined,
  previous: number | null | undefined,
): number | null | undefined {
  if (edited === true) {
    return submitted;
  }
  if (edited === false || submitted == null || submitted === previous) {
    return undefined;
  }
  return submitted;
}

function decisionAt(timestamp?: string | null) {
  return timestamp == null ? undefined : new Date(Math.min(Date.now(), parseClimbedAt(timestamp).getTime()));
}

// Check inside the tick transaction. A cached grade, stale
// offline choice or an untouched snapshot from another angle is not a vote.
// Ignore this whole logical tick, including any grouped attempt twins.
async function requireFirstSendGrade(tx: Transaction, tick: BoardseshTick, group: string[]) {
  const { boardType, climbUuid, angle } = tick;
  const pinned = pinnedCommunityGradeSql({
    boardType: sql`${boardType}`,
    climbUuid: sql`${climbUuid}`,
    angle: sql`${angle}`,
  });
  const result = await tx.execute(sql`
    SELECT 1 WHERE ${pinned} IS NOT NULL OR EXISTS (
      SELECT 1 FROM board_climb_ratings
      WHERE board_type = ${boardType} AND climb_uuid = ${climbUuid} AND angle = ${angle}
        AND difficulty_updated_at IS NOT NULL AND difficulty IS NOT NULL
        AND (kilter_detached_at IS NULL OR difficulty_origin <> 'kilter_pull')
    ) OR EXISTS (
      SELECT 1 FROM board_climb_stats
      WHERE board_type = ${boardType} AND climb_uuid = ${climbUuid} AND angle = ${angle}
        AND tick_graded_at IS NULL AND display_difficulty > 1
    ) OR EXISTS (
      SELECT 1 FROM boardsesh_ticks
      WHERE board_type = ${boardType} AND climb_uuid = ${climbUuid} AND angle = ${angle}
        AND status IN ('flash','send') AND kilter_detached_at IS NULL
        AND ${notInArray(boardseshTicks.uuid, group)}
    )
  `);
  if (rowsFromResult(result).length === 0) {
    throw new GraphQLError('A grade is required for the first send of an ungraded spray climb.', {
      extensions: { code: 'BAD_USER_INPUT', reason: 'SPRAY_CLIMB_GRADE_REQUIRED' },
    });
  }
}

export async function saveTickOpinion(
  tx: Transaction,
  tick: BoardseshTick,
  input: OpinionInput,
  previous?: BoardseshTick,
  group = [tick.uuid],
): Promise<void> {
  if (!climbOpinionWritesEnabled()) {
    return;
  }
  const rating = changedField(input.qualityEdited, input.quality, previous?.quality);
  const difficulty = changedField(input.difficultyEdited, input.difficulty, previous?.difficulty);

  // Use the time the climber chose the vote, including offline. For an older
  // queued save the only reliable timestamp is the climb date. A phone with
  // a fast clock must not prevent a climber revising a vote in the future.
  const submittedAt =
    input.opinionAt ??
    (!previous && input.qualityEdited == null && input.difficultyEdited == null ? tick.climbedAt : undefined);
  const decision = decisionAt(submittedAt);

  const firstSendCandidate =
    tick.boardType === 'spray' &&
    tick.status !== 'attempt' &&
    climbOpinionReadsEnabled() &&
    (!previous || previous.status === 'attempt' || previous.angle !== tick.angle);
  // A graded project doesn't require a replacement grade if the climber
  // withdraws their earlier suggestion while sending it. Otherwise verify
  // after the write so only an accepted grade can qualify a new project.
  if (firstSendCandidate && difficulty === null) {
    await requireFirstSendGrade(tx, tick, group);
  }
  const changed = await upsertClimbOpinion(tx, {
    userId: tick.userId,
    boardType: tick.boardType,
    climbUuid: tick.climbUuid,
    angle: tick.angle,
    rating,
    difficulty,
    status: tick.status,
    boardId: tick.boardId,
    decidedAt: decision,
    ratingDecidedAt: decisionAt(input.qualityOpinionAt),
  });
  if (firstSendCandidate && difficulty !== null) {
    await requireFirstSendGrade(tx, tick, group);
  }
  if (changed && !previous && climbOpinionReadsEnabled()) {
    await markClimbStatsRecomputePending(tx, [tick]);
  }
}

/**
 * Under the user lock, reconcile the entire logical tick after an edit or
 * delete and return the distinct keys for stats refresh. Older ticks can
 * still carry a retired UUID. Keep it on the log, but resolve both the
 * withdrawal and the destination vote to the same canonical climb as a save.
 */
export async function reconcileTickOpinions(
  tx: Transaction,
  previous: (TickKey & Pick<BoardseshTick, 'uuid'>)[],
  edit?: { tick: BoardseshTick; input: OpinionInput; original: BoardseshTick },
): Promise<TickKey[]> {
  if (
    edit &&
    edit.input.opinionAngle !== undefined &&
    edit.input.opinionAngle !== edit.tick.angle &&
    (edit.input.qualityEdited || edit.input.difficultyEdited)
  ) {
    throw new GraphQLError('The tick moved to another angle. Reopen it before voting.', {
      extensions: { code: 'BAD_USER_INPUT', reason: 'TICK_ANGLE_CHANGED' },
    });
  }
  const enabled = climbOpinionWritesEnabled();
  const aliases = new Map<string, string>();
  const canonical = async ({ userId, boardType, climbUuid, angle }: TickKey): Promise<TickKey | null> => {
    const target = enabled ? await findCanonicalClimbUuid(tx, boardType, climbUuid, aliases) : climbUuid;
    return target === null ? null : { userId, boardType, angle, climbUuid: target };
  };
  const identity = (key: TickKey) => JSON.stringify([key.userId, key.boardType, key.climbUuid, key.angle]);
  const affected = new Map<string, TickKey>();
  for (const tick of previous) {
    const key = await canonical(tick);
    if (key) {
      affected.set(identity(key), key);
    }
  }
  const destination = edit && (await canonical(edit.tick));
  if (enabled) {
    const keep = destination && identity(destination);
    for (const [id, key] of affected) {
      if (id !== keep) {
        await withdrawClimbOpinionIfNoTicks(tx, key, decisionAt(edit?.input.opinionAt));
      }
    }
    if (edit && destination) {
      await saveTickOpinion(
        tx,
        { ...edit.tick, ...destination },
        edit.input,
        edit.original,
        previous.map(({ uuid }) => uuid),
      );
    }
  }
  if (destination) {
    affected.set(identity(destination), destination);
  }
  // The physical tick remains on its stored key. Refresh its send count
  // as well as the canonical vote, including both sides of a move.
  const literal = new Map<string, TickKey>();
  for (const { userId, boardType, climbUuid, angle } of edit ? [...previous, edit.tick] : previous) {
    const key = { userId, boardType, climbUuid, angle };
    literal.set(identity(key), key);
  }
  // Acquire shared stats markers in global order across different users'
  // opposing angle moves. The inline refresh still runs immediately.
  const keys = [...new Map([...literal, ...affected]).values()];
  if (climbOpinionReadsEnabled()) {
    await markClimbStatsRecomputePending(tx, keys);
  }
  return keys;
}
