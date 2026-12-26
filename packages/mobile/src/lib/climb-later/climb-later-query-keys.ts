/**
 * Under `['localTicks']` because each save says whether the climb was sent: every
 * tick that is logged, edited, deleted or pulled already refreshes that prefix, so
 * the marks are worked out again from SQLite with no request.
 */
export function localClimbLaterQueryKey(userId: string) {
  return ['localTicks', 'climbLater', userId] as const;
}

/**
 * Not invalidated by a new tick: a send must not cost a request for the whole list,
 * and the store is told (`noteTick`). An edit or a delete can take the mark off
 * again, so those do (`invalidateTickDependents`). Nobody reads this key while
 * SQLite answers.
 */
export function myClimbLaterQueryKey(userId: string) {
  return ['myClimbLater', userId] as const;
}
