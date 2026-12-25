import type { ClimbVideoWatchRow } from '@boardsesh/db/schema';

type Detail = {
  furthestMs: number;
  watchedMs: number;
  replays: number;
  slowedDown: boolean;
  openedClimb: boolean;
  putOnBoard: boolean;
};
type NoDetail = { [Field in keyof Detail]: null };
/** What is kept about one climber and one video. The detail is all there or not at all. */
export type Watch = Pick<ClimbVideoWatchRow, 'firstWatchedAt' | 'lastWatchedAt'> & (Detail | NoDetail);
export type StoredWatch = Pick<ClimbVideoWatchRow, 'firstWatchedAt' | 'lastWatchedAt' | keyof Detail>;

/** One look at a video, as the phone tells it. Without a detail the phone may not say how they watched. */
export type SentWatch = { videoId: string; watchedAt: Date; detail: Detail | null };
/** `happenedAt` is `watchedAt` by our clock, however wrong the phone's is. */
export type Look = SentWatch & { happenedAt: Date };

const noDetail: NoDetail = {
  furthestMs: null,
  watchedMs: null,
  replays: null,
  slowedDown: null,
  openedClimb: null,
  putOnBoard: null,
};

/** Far more than anybody watches one video, and far less than the column holds. */
export const MOST_WATCHED_MS = 24 * 60 * 60 * 1000;
export const MOST_REPLAYS = 10_000;

const storedDetail = (stored: StoredWatch | undefined): Detail | null =>
  stored && stored.furthestMs !== null
    ? {
        furthestMs: stored.furthestMs,
        watchedMs: stored.watchedMs ?? 0,
        replays: stored.replays ?? 0,
        slowedDown: stored.slowedDown ?? false,
        openedClimb: stored.openedClimb ?? false,
        putOnBoard: stored.putOnBoard ?? false,
      }
    : null;

function addDetail(known: Detail | null, sent: Detail, isNewLook: boolean): Detail {
  return {
    furthestMs: Math.max(known?.furthestMs ?? 0, sent.furthestMs),
    watchedMs: Math.min((known?.watchedMs ?? 0) + (isNewLook ? sent.watchedMs : 0), MOST_WATCHED_MS),
    replays: Math.min((known?.replays ?? 0) + (isNewLook ? sent.replays : 0), MOST_REPLAYS),
    slowedDown: (known?.slowedDown ?? false) || sent.slowedDown,
    openedClimb: (known?.openedClimb ?? false) || sent.openedClimb,
    putOnBoard: (known?.putOnBoard ?? false) || sent.putOnBoard,
  };
}

/**
 * What to keep about one video, from what is there and what a phone sent, in any order.
 * Nothing goes back: not the last time, not the furthest point.
 *
 * Time and replays only add up for a look that is later than every one we have. So a
 * phone that sends the same thing twice counts once. What a second phone sends late can
 * be missing from the two sums, and that is the better mistake.
 *
 * `watchedAt` stays as the phone said it, or the same look could count as a later one
 * when it is sent again. What we compare with our own clock is `happenedAt`.
 *
 * `detailSince` is when the climber allowed us to keep how they watch. Null when they
 * don't: then there is no detail afterwards, whatever was stored.
 */
export function mergeWatches(stored: StoredWatch | undefined, looks: Look[], detailSince: Date | null): Watch {
  const inOrder = [...looks].sort((one, other) => one.watchedAt.getTime() - other.watchedAt.getTime());
  let firstWatchedAt = stored?.firstWatchedAt ?? inOrder[0].watchedAt;
  let lastWatchedAt = stored?.lastWatchedAt;
  let detail = detailSince && storedDetail(stored);
  for (const look of inOrder) {
    const isNewLook = !lastWatchedAt || look.watchedAt > lastWatchedAt;
    if (look.detail && detailSince && look.happenedAt >= detailSince) {
      detail = addDetail(detail, look.detail, isNewLook);
    }
    firstWatchedAt = look.watchedAt < firstWatchedAt ? look.watchedAt : firstWatchedAt;
    lastWatchedAt = isNewLook ? look.watchedAt : lastWatchedAt;
  }
  return { firstWatchedAt, lastWatchedAt: lastWatchedAt ?? firstWatchedAt, ...(detail ?? noDetail) };
}
