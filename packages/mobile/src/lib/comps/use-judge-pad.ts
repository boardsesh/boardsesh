import { useCallback, useMemo } from 'react';
import { hapticLight } from '../haptics';
import { foldWaitingTaps } from './comp-optimistic-fold';
import { historyFor, isCategoryBlocked, pinnedFor, waitingFor, type CompTapKind } from './comp-score-outbox';
import { compScoreOutbox, makeCompTap, useCompOutboxState } from './comp-score-outbox-store';
import { judgePadModel, padBase, padCategoryUuid, type JudgePadModel } from './comp-judge-pad-model';
import { useCompLive } from './use-comp-snapshots';

export type JudgePadActions = {
  /** Fell or Sent for whoever is up now. The new tap's id, or null when nothing was kept. */
  score: (kind: 'top' | 'fall') => string | null;
  withdraw: (entrantUuid: string) => string | null;
  /** Undo a go: a void aimed at it. */
  undo: (targetEventId: string) => string | null;
  /** Send now: ends a wait or a refused block. */
  retry: () => void;
  /** Throw away this category's waiting taps. */
  discardWaiting: () => void;
  /** The judge read the line saying a refused tap didn't count. */
  dismissRefusal: (tapId: string) => void;
};

/**
 * Everything the judge pad needs for one category: the staff stream, the
 * outbox's taps for the category folded onto it, and the taps' actions.
 * `categoryUuid` defaults to the comp's live category, else the next to start
 * (`padCategoryUuid`).
 *
 * While a sent tap is unanswered the pad folds onto the snapshot pinned when it
 * left, not the newest one, which may already hold it, until the comp moves
 * the category on (`padBase`).
 */
export function useJudgePad(compUuid: string | null, categoryUuid: string | null, options: { enabled: boolean }) {
  const live = useCompLive(compUuid, options);
  const outbox = useCompOutboxState();
  const snapshot = live.snapshot;
  const activeCategoryUuid = categoryUuid ?? (snapshot ? padCategoryUuid(snapshot) : null);

  const waiting = useMemo(
    () => (activeCategoryUuid ? waitingFor(outbox, activeCategoryUuid) : []),
    [outbox, activeCategoryUuid],
  );
  const history = useMemo(
    () => (activeCategoryUuid ? historyFor(outbox, activeCategoryUuid) : []),
    [outbox, activeCategoryUuid],
  );
  const pinned = activeCategoryUuid ? pinnedFor(outbox, activeCategoryUuid) : null;
  const base = padBase(pinned, snapshot, activeCategoryUuid);
  const optimistic = useMemo(
    () => (base && activeCategoryUuid ? foldWaitingTaps(base, activeCategoryUuid, waiting, history) : null),
    [base, activeCategoryUuid, waiting, history],
  );
  const model: JudgePadModel | null = useMemo(
    () =>
      base && optimistic
        ? judgePadModel({
            snapshot: base,
            category: optimistic.category,
            waiting,
            history,
            refusedTapIds: optimistic.refusedTapIds,
          })
        : null,
    [base, optimistic, waiting, history],
  );

  const enqueue = useCallback(
    (kind: CompTapKind, fields: { entrantUuid?: string | null; rungUuid?: string | null; targetEventId?: string }) => {
      if (!compUuid || !activeCategoryUuid) {
        return null;
      }
      const tap = makeCompTap({ compUuid, categoryUuid: activeCategoryUuid, kind, ...fields });
      if (!compScoreOutbox.enqueue(tap)) {
        return null;
      }
      hapticLight();
      return tap.id;
    },
    [compUuid, activeCategoryUuid],
  );

  const upNowUuid = model?.upNow?.entrantUuid ?? null;
  const climbRungUuid = model?.climb?.rungUuid ?? null;
  const canScore = model?.canScore ?? false;
  const actions = useMemo<JudgePadActions>(
    () => ({
      score: (kind) =>
        canScore && upNowUuid && climbRungUuid
          ? enqueue(kind, { entrantUuid: upNowUuid, rungUuid: climbRungUuid })
          : null,
      withdraw: (entrantUuid) => (climbRungUuid ? enqueue('withdraw', { entrantUuid, rungUuid: climbRungUuid }) : null),
      undo: (targetEventId) => enqueue('void', { targetEventId }),
      retry: () => {
        if (activeCategoryUuid) {
          compScoreOutbox.flush(activeCategoryUuid);
        }
      },
      discardWaiting: () => {
        if (activeCategoryUuid) {
          compScoreOutbox.discard(activeCategoryUuid);
        }
      },
      dismissRefusal: (tapId) => compScoreOutbox.dismissRefusal(tapId),
    }),
    [canScore, upNowUuid, climbRungUuid, enqueue, activeCategoryUuid],
  );

  return useMemo(
    () => ({
      snapshot,
      model,
      actions,
      isWaiting: live.isWaiting,
      waitingCount: waiting.length,
      /** Some waiting tap has left the phone: the server may already have counted it. */
      waitingSent: waiting.some((tap) => tap.firstSentAt !== null),
      blocked: activeCategoryUuid !== null && isCategoryBlocked(outbox, activeCategoryUuid) && waiting.length > 0,
      // Read with the state: an owner change always commits a new state.
      signedIn: compScoreOutbox.getOwner() !== null,
      applySnapshot: live.applySnapshot,
    }),
    [snapshot, model, actions, live.isWaiting, waiting, outbox, live.applySnapshot],
  );
}
