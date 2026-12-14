// Where the "no offer for a while" stamp lives: the synchronous settings store
// (`logbookOfferNoneUntilV1`), beside the MoonBoard invite's record. The rules
// are pure and tested in logbook-offer-gate.ts; this file only reads and writes.
// A stamp means the server last answered null; sign-out and an account switch clear it.
import { getSetting, setSetting } from '../../settings';
import {
  isLogbookOfferReadSnoozed,
  stampAfterLogbookOfferRead,
  stampForAccount,
  type LogbookOfferNoneStamp,
  type LogbookOfferReadOutcome,
} from './logbook-offer-gate';

function readStamp(): LogbookOfferNoneStamp | null {
  const stored = getSetting('logbookOfferNoneUntilV1');
  if (stored === null || typeof stored !== 'object') {
    return null;
  }
  return typeof stored.userId === 'string' && typeof stored.until === 'number' ? stored : null;
}

function writeStamp(next: LogbookOfferNoneStamp | null): void {
  const current = readStamp();
  if (current?.userId === next?.userId && current?.until === next?.until) {
    return;
  }
  setSetting('logbookOfferNoneUntilV1', next);
}

export function isLogbookOfferSnoozedFor(userId: string, now = Date.now()): boolean {
  return isLogbookOfferReadSnoozed(readStamp(), userId, now);
}

export function noteLogbookOfferRead(outcome: LogbookOfferReadOutcome, userId: string, now = Date.now()): void {
  writeStamp(stampAfterLogbookOfferRead(outcome, userId, now, readStamp()));
}

/** Signed out (`null`) or another account in: the stamp goes. */
export function syncLogbookOfferSnoozeAccount(userId: string | null): void {
  writeStamp(stampForAccount(readStamp(), userId));
}
