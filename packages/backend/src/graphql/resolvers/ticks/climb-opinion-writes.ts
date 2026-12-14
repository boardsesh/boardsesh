import type { BoardseshTick } from '@boardsesh/db/schema';
import { climbOpinionWritesEnabled, upsertClimbOpinion, withdrawClimbOpinionIfNoTicks } from '@boardsesh/db/queries';
import type { TickOpinionIntent } from '@boardsesh/shared-schema';
import type { db } from '../../../db/client';
import { parseClimbedAt } from '@boardsesh/db/queries/sessions/inferred';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type TickKey = Pick<BoardseshTick, 'userId' | 'boardType' | 'climbUuid' | 'angle'>;
type OpinionInput = TickOpinionIntent & Pick<Partial<BoardseshTick>, 'quality' | 'difficulty'>;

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

export async function saveTickOpinion(
  tx: Transaction,
  tick: BoardseshTick,
  input: OpinionInput,
  previous?: BoardseshTick,
): Promise<void> {
  if (!climbOpinionWritesEnabled()) {
    return;
  }
  const rating = changedField(input.qualityEdited, input.quality, previous?.quality);
  const difficulty = changedField(input.difficultyEdited, input.difficulty, previous?.difficulty);
  if (rating === undefined && difficulty === undefined) {
    return;
  }

  // Use the time the climber chose the vote, including offline. For an older
  // queued save the only reliable timestamp is the climb date. A phone with
  // a fast clock must not prevent a climber revising a vote in the future.
  const submittedAt =
    input.opinionAt ??
    (!previous && input.qualityEdited == null && input.difficultyEdited == null ? tick.climbedAt : undefined);
  const decision =
    submittedAt == null ? undefined : new Date(Math.min(Date.now(), parseClimbedAt(submittedAt).getTime()));

  await upsertClimbOpinion(tx, {
    userId: tick.userId,
    boardType: tick.boardType,
    climbUuid: tick.climbUuid,
    angle: tick.angle,
    rating,
    difficulty,
    status: tick.status,
    boardId: tick.boardId,
    decidedAt: decision,
  });
}

/** Called under the same user lock after all physical rows of a logical tick have moved or been removed. */
export async function clearVacatedOpinions(tx: Transaction, previous: TickKey[], next?: TickKey): Promise<void> {
  if (!climbOpinionWritesEnabled()) {
    return;
  }
  const processed = new Set<string>();
  for (const { userId, boardType, climbUuid, angle } of previous) {
    if (next && next.boardType === boardType && next.climbUuid === climbUuid && next.angle === angle) {
      continue;
    }
    const key = JSON.stringify([userId, boardType, climbUuid, angle]);
    if (processed.has(key)) {
      continue;
    }
    processed.add(key);
    await withdrawClimbOpinionIfNoTicks(tx, { userId, boardType, climbUuid, angle });
  }
}
