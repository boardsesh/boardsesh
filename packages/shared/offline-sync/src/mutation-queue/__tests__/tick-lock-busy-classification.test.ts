import { describe, it, expect } from 'vitest';

import { isPermanentRejection, isRetryable, isServerFailureSignal } from '../error-classification';

/**
 * The backend answers a tick save that waited too long for the climber's tick lock
 * (an import or pull batch holding it) with the STRING code `TICK_LOCK_BUSY` over
 * HTTP 200 (`tick-mutation-concurrency.ts` in packages/backend). The save never
 * reached its insert, so the queued tick must stay queued and drain on a later
 * attempt with the same uuid.
 */
function tickLockBusy() {
  return Object.assign(new Error('Your logbook is busy syncing. Please try again in a moment.'), {
    response: {
      status: 200,
      errors: [{ message: 'Your logbook is busy syncing.', extensions: { code: 'TICK_LOCK_BUSY' } }],
    },
  });
}

describe('a TICK_LOCK_BUSY answer from saveTick', () => {
  it('is retryable, so the queued tick is replayed instead of dead-lettered', () => {
    expect(isRetryable(tickLockBusy())).toBe(true);
    expect(isPermanentRejection(tickLockBusy())).toBe(false);
  });

  it('is not read as a server failure, so no health probe runs for it', () => {
    expect(isServerFailureSignal(tickLockBusy())).toBe(false);
  });
});
