// The one place that ties the sync's background hold to the system card. While the climber is away the engine may go on
// with a board only if a system task keeps the app running for it: SQLite work in an app that is being suspended
// crashes it. So the hold is what the card says, read again on everything that can change it, in the same call.
// Nothing here waits, and nothing else sets a hold. docs/data/offline-sync.md ("Background hold") has the engine's half.

import { isSigningOut, parseOfflineBoardKey, type OfflineBoardLike } from '@boardsesh/offline-sync';
import { movesByItself } from '@boardsesh/long-tasks';
import type { WorkHandle } from '../../background-work/share-work';
import { DOWNLOAD_KIND, scopeKeyOf } from '../adapters/board-download-record';
import type { LongTasks } from '../registry';
import { followTasks } from './follow-tasks';

export type DownloadHoldIO = {
  tasks: Pick<LongTasks, 'ids' | 'get' | 'subscribeIds' | 'subscribeTask'>;
  work: Pick<WorkHandle, 'isOnCard' | 'onCardChange' | 'onExpiring'>;
  isAway: () => boolean;
  /** Hears the app leave before the engine does, and come back after it. */
  onAway: (listener: () => void) => () => void;
  hold: (boards: readonly OfflineBoardLike[]) => void;
  release: () => void;
  /** Asks the engine to start again: it stopped before the hold was there. */
  wake: () => void;
};

/** Starts it. Returns the way to stop it, which also lets go. */
export function followDownloadHold({ tasks, work, isAway, onAway, hold, release, wake }: DownloadHoldIO): () => void {
  let isHolding = false;

  /** The same tasks as the policy has on the card: what the climber asked for and that comes further by itself. */
  const boardsOnCard = () =>
    tasks.ids().flatMap((id) => {
      const record = tasks.get(id);
      const isOnCard = record?.kind === DOWNLOAD_KIND && record.origin === 'user' && movesByItself(record.state);
      return (isOnCard && parseOfflineBoardKey(scopeKeyOf(record))) || [];
    });

  const look = () => {
    // The card first: without it nothing may hold, whatever the tasks say.
    const boards = work.isOnCard() && isAway() && !isSigningOut() ? boardsOnCard() : [];
    isHolding = boards.length > 0;
    if (isHolding) {
      hold(boards);
    } else {
      release();
    }
  };
  /** The system said yes with the app already gone, so the engine has stopped by now. */
  const lookAtCard = () => {
    const wasHolding = isHolding;
    look();
    if (isHolding && !wasHolding) {
      wake();
    }
  };

  const leave = [
    onAway(look),
    work.onCardChange(lookAtCard),
    // Half a second is left. Let go and nothing else: no list is read, nothing is awaited. That call also interrupts the
    // statement the sync is in. The card change that follows looks again, and finds no card.
    work.onExpiring(() => {
      isHolding = false;
      release();
    }),
    // An adapter tells its rows one microtask after its engine changed, so for that long a board that just ended is still
    // held. That is safe: `look` asks for the card first, and the end of the card is heard without waiting for a row.
    followTasks(tasks, new Set([DOWNLOAD_KIND]), look),
  ];
  look();
  return () => {
    leave.forEach((stopHearing) => stopHearing());
    release();
  };
}
