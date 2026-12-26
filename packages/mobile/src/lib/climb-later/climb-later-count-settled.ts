import type { QueryClient } from '@tanstack/react-query';
import { wasUserDataPulled } from '../../sync/sync-status';
import { localClimbLaterQueryKey, myClimbLaterQueryKey } from './climb-later-query-keys';

/** The store takes an answer in an effect, after the render that follows it. */
const STORE_TAKES_ANSWER_MS = 250;

/**
 * Whether the number of climbs in the store will stand when nobody taps. While
 * the list is read again it can move.
 *
 * So it can when it comes from SQLite and this launch has not pulled the
 * favorites yet. Another phone may have saved or removed since, and on the first
 * launch after favorites became Climb later the phone still holds hearts the
 * server never had, and counts a duplicate as a climb of its own
 * (`packages/shared/offline-sync/src/sync/favorite-rows.ts`). With no signal
 * there is no pull, so the number stays unsettled.
 *
 * An answer from the server is right at once.
 */
export function isClimbLaterCountSettled(queryClient: QueryClient, userId: string): boolean {
  const localKey = localClimbLaterQueryKey(userId);
  const isMoving = [localKey, myClimbLaterQueryKey(userId)].some((queryKey) => {
    const read = queryClient.getQueryState(queryKey);
    return read?.fetchStatus === 'fetching' || Date.now() - (read?.dataUpdatedAt ?? 0) < STORE_TAKES_ANSWER_MS;
  });
  if (isMoving) {
    return false;
  }
  const local = queryClient.getQueryData<{ saves: unknown }>(localKey);
  return !local?.saves || wasUserDataPulled();
}
