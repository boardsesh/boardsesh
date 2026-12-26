import { climbLaterStore } from '@boardsesh/climb-actions';
import {
  CLEAR_CLIMB_LATER_LIST,
  GET_CLIMB_LATER_CLEAR_PREVIEW,
  type ClearClimbLaterListMutationResponse,
  type ClearClimbLaterListMutationVariables,
  type GetClimbLaterClearPreviewQueryResponse,
} from '@boardsesh/graphql/operations';
import type { ClimbLaterClearPreview, ClimbLaterClearScope } from '@boardsesh/shared-schema';
import { smartListKeyPrefix, removeClimbsFromSmartList } from '@boardsesh/playlists-react';
import { dropFavoritesLocal } from '../../hooks/favorite-offline-writes';
import { scheduleDrain } from '../../hooks/use-offline-mutations';
import { offlineWriteFetch } from '../../offline/offline-write-transport';
import { reportHandledError } from '../error-reporting';
import { getHttpClient } from '../graphql/client';
import { setClimbLaterClearing, setClimbLaterCounting } from './climb-later-clear-state';
import { myClimbLaterQueryKey } from './climb-later-query-keys';
import { networkWritesDone, outboxOf, refreshList, usableSession, type ClimbLaterSession } from './climb-later-session';

// Clear list and Remove sent climbs. They delete favourites, for some climbers
// years of them, so the server says which climbs go: `climbLaterClearPreview` counts
// them for the confirm, and the clear is sent with the time that count was made up
// to and with the count itself. A climb saved after it stays, and when more would go
// than the climber was told, none do. Online only: a clear has no outbox.

/** How long the count waits for writes that are being sent, and the end for the list to be read again. */
export const CLEAR_WAIT_LIMIT_MS = 5000;
const CLEAR_POLL_MS = 100;

const wait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Writes of this phone are not on the server yet, so it cannot count them. Dead letters never get there. */
async function hasWritesWaiting(session: ClimbLaterSession): Promise<boolean> {
  const waiting = await outboxOf(session)?.getFirstAsync(
    `SELECT 1 FROM pending_mutations WHERE status = 'pending'
       AND table_name IN ('user_favorites', 'user_climb_later', 'boardsesh_ticks') LIMIT 1`,
  );
  return waiting != null;
}

/** Sends what this phone still has waiting. False when that did not work out in time. */
async function sendWaitingWrites(session: ClimbLaterSession): Promise<boolean> {
  const deadline = Date.now() + CLEAR_WAIT_LIMIT_MS;
  const areNetworkWritesDone = await Promise.race([
    networkWritesDone(session).then(() => true),
    wait(CLEAR_WAIT_LIMIT_MS).then(() => false),
  ]);
  if (!areNetworkWritesDone) {
    return false;
  }
  while (await hasWritesWaiting(session)) {
    const db = outboxOf(session);
    if (!db || Date.now() >= deadline || usableSession() !== session) {
      return false;
    }
    // Does nothing while one is running.
    scheduleDrain(db, session.queryClient, offlineWriteFetch);
    await wait(CLEAR_POLL_MS);
  }
  return true;
}

/** What the confirm says and the clear is sent with, for the account it was counted for. */
export type ClimbLaterClearPlan = ClimbLaterClearPreview & { session: ClimbLaterSession };

/**
 * Counts what a clear would take off, on the server. `syncing` when saves or sends
 * of this phone have not reached it yet: the number would be wrong, and a climb
 * still on its way would be left on a list that says it is cleared. Null when the
 * account changed meanwhile. Rejects when the server cannot be asked.
 */
export async function planClimbLaterClear(): Promise<ClimbLaterClearPlan | 'syncing' | null> {
  const session = usableSession();
  if (!session) {
    return null;
  }
  setClimbLaterCounting(true);
  try {
    if (!(await sendWaitingWrites(session))) {
      return usableSession() === session ? 'syncing' : null;
    }
    const { climbLaterClearPreview } =
      await getHttpClient().request<GetClimbLaterClearPreviewQueryResponse>(GET_CLIMB_LATER_CLEAR_PREVIEW);
    return usableSession() === session ? { ...climbLaterClearPreview, session } : null;
  } finally {
    if (usableSession() === session) {
      setClimbLaterCounting(false);
    }
  }
}

/**
 * Takes the counted climbs off: all of them, or those sent. Answers with how many
 * went, or null when the account changed meanwhile. `changed` when more would go by
 * now than the climber was told: then none did, and they have to be asked again.
 * Rejects when the server did not
 * do it, and then the phone is as it was.
 *
 * The phone drops exactly the climbs the server names. One that was tapped again
 * since the confirm opened stays, there and here.
 */
export async function clearClimbLater(
  { session, savedBefore, climbCount, sentCount }: ClimbLaterClearPlan,
  scope: ClimbLaterClearScope,
): Promise<number | 'changed' | null> {
  if (usableSession() !== session) {
    return null;
  }
  if (savedBefore == null) {
    return 0;
  }
  const { queryClient, userId } = session;
  let isChanged = false;
  setClimbLaterClearing(true);
  try {
    const { clearClimbLaterList } = await getHttpClient().request<
      ClearClimbLaterListMutationResponse,
      ClearClimbLaterListMutationVariables
    >(CLEAR_CLIMB_LATER_LIST, {
      input: { scope, savedBefore, confirmedCount: scope === 'SENT' ? sentCount : climbCount },
    });
    if (usableSession() !== session) {
      return null;
    }
    const { removed, confirmAgain } = clearClimbLaterList;
    if (confirmAgain) {
      isChanged = true;
      return 'changed';
    }
    const db = outboxOf(session);
    if (db) {
      // The next pull brings the same removals, so a phone that cannot write now catches up.
      await dropFavoritesLocal(db, userId, removed).catch((error: unknown) =>
        reportHandledError(error, { tags: { source: 'climb-later', kind: 'clear-local' } }),
      );
    }
    if (usableSession() !== session) {
      return null;
    }
    // Not from the store's own news: the pages can hold climbs the store has not heard of.
    removeClimbsFromSmartList(queryClient, 'CLIMB_LATER', new Set(removed.map(({ climbUuid }) => climbUuid)));
    climbLaterStore.dropClimbs(removed);
    return removed.length;
  } finally {
    // After a failure too: the server can have cleared before its answer was lost.
    if (usableSession() === session) {
      refreshList(session);
      void queryClient.invalidateQueries({ queryKey: myClimbLaterQueryKey(userId) });
      const listRead = queryClient.invalidateQueries(
        { queryKey: smartListKeyPrefix('CLIMB_LATER') },
        { cancelRefetch: false },
      );
      // Until the list is read again an empty page says that climbs are being taken
      // off, not that nothing is saved: the next page can still hold some.
      // Nothing went when the count was off, so the next question need not wait.
      if (!isChanged) {
        await Promise.race([listRead, wait(CLEAR_WAIT_LIMIT_MS)]);
      }
      if (usableSession() === session) {
        setClimbLaterClearing(false);
      }
    }
  }
}
