/**
 * Under `['localTicks']` because each save says whether the climb was sent: every
 * tick that is logged, edited, deleted or pulled already refreshes that prefix, so
 * the marks are worked out again from SQLite with no request.
 */
export function localClimbLaterQueryKey(userId: string) {
  return ['localTicks', 'climbLater', userId] as const;
}

/** Never invalidated by a tick: a send must not cost a request for the whole list. */
export function myClimbLaterQueryKey(userId: string) {
  return ['myClimbLater', userId] as const;
}
