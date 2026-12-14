import type { BoardseshTick } from '@boardsesh/db/schema';
import {
  climbOpinionWritesEnabled,
  climbOpinionReadsEnabled,
  markClimbStatsRecomputePending,
  resolveCanonicalClimbUuid,
  upsertClimbOpinion,
  withdrawClimbOpinionIfNoTicks,
} from '@boardsesh/db/queries';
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
  });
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
  previous: TickKey[],
  edit?: { tick: BoardseshTick; input: OpinionInput; original: BoardseshTick },
): Promise<TickKey[]> {
  const enabled = climbOpinionWritesEnabled();
  const aliases = new Map<string, string>();
  const canonical = async ({ userId, boardType, climbUuid, angle }: TickKey): Promise<TickKey> => ({
    userId,
    boardType,
    angle,
    climbUuid: enabled ? await resolveCanonicalClimbUuid(tx, boardType, climbUuid, aliases) : climbUuid,
  });
  const identity = (key: TickKey) => JSON.stringify([key.userId, key.boardType, key.climbUuid, key.angle]);
  const affected = new Map<string, TickKey>();
  for (const tick of previous) {
    const key = await canonical(tick);
    affected.set(identity(key), key);
  }
  const destination = edit && (await canonical(edit.tick));
  if (enabled) {
    const keep = destination && identity(destination);
    for (const [id, key] of affected) {
      if (id !== keep) {
        await withdrawClimbOpinionIfNoTicks(tx, key);
      }
    }
    if (edit && destination) {
      await saveTickOpinion(tx, { ...edit.tick, ...destination }, edit.input, edit.original);
    }
  }
  if (destination) {
    affected.set(identity(destination), destination);
  }
  // Acquire shared stats markers in global order across different users'
  // opposing angle moves. The inline refresh still runs immediately.
  const keys = [...affected.values()];
  if (climbOpinionReadsEnabled()) {
    await markClimbStatsRecomputePending(tx, keys);
  }
  return keys;
}
