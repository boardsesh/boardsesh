import { BOARD_LOOKUP_TIMEOUT_MS } from '@boardsesh/shared-schema/board-lookup';

// Next can render metadata again after a page failure in a new React cache
// scope with the same headers. Share only the expiry. Node's timeout registry
// holds a timer with the request's async context (including these headers).
// Keeping its AbortSignal here would keep that entire request reachable.
const deadlines = new WeakMap<Headers, Map<string, number>>();

export function boardLookupSignal(incoming: Headers, slug: string): AbortSignal {
  let boards = deadlines.get(incoming);
  if (!boards) {
    boards = new Map();
    deadlines.set(incoming, boards);
  }
  const now = performance.now();
  const expiresAt = boards.get(slug);
  if (expiresAt === undefined) {
    boards.set(slug, now + BOARD_LOOKUP_TIMEOUT_MS);
    return AbortSignal.timeout(BOARD_LOOKUP_TIMEOUT_MS);
  }
  // Stop a second render before credential admission, even if timers are delayed.
  if (expiresAt <= now) {
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  }
  return AbortSignal.timeout(Math.ceil(expiresAt - now));
}
