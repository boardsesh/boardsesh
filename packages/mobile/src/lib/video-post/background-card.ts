// What the system's card says about all that a climber is posting, as plain numbers: the words are the caller's.

import type { PostView } from './post-views';
import type { PostingNow } from './posting-now';

/**
 * How far the whole run is, from 0 to 1. Each video counts twice: once for being made ready and once for going up.
 * One that needed no cut has the first half as soon as it is in the upload queue. The card never goes back, so a
 * failure that takes a video out of the run only holds it still for a while.
 */
export function cardFraction({ total, preparing, percent }: PostingNow, cutDone: number): number {
  if (total <= 0) {
    return 0;
  }
  const madeReady = total - preparing + (preparing > 0 ? cutDone : 0);
  const sent = ((percent ?? 0) * total) / 100;
  return Math.min(1, Math.max(0, (madeReady + sent) / (2 * total)));
}

/** Nothing moves without the climber, or nothing is left at all. */
export const isStill = (posting: PostingNow | null): boolean =>
  posting === null || posting.onTheirWay <= posting.waiting;

/** What a phone in the background says once the run is over. */
export type PostedNotice =
  | { kind: 'live'; climbName: string | null; count: number; ids: readonly string[] }
  | { kind: 'failed' };

export const liveNotice = (up: readonly Pick<PostView, 'id' | 'climb'>[]): PostedNotice => ({
  kind: 'live',
  climbName: up.length === 1 ? (up[0]?.climb.name ?? null) : null,
  count: up.length,
  ids: up.map(({ id }) => id),
});
