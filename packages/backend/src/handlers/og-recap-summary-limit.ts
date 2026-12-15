import type { IncomingMessage } from 'node:http';
import { checkRateLimitRedis } from '../utils/redis-rate-limiter';
import { RECAP_SUMMARY_CALLER_HEADER, verifyRecapSummaryCaller } from '../services/og-family/recap-summary-caller';

const WINDOW_MS = 60_000;
/** One visitor's recap page reads: the image's own per-address number. */
const VISITOR_MAX = 120;
/** Every visitor's recap page read together: 50 a second, far above real traffic, a stop for forged visitors. */
const WWW_MAX = 3000;
/** Reads www could not put a visitor on, together: the family's peer ceiling. */
const UNATTRIBUTED_MAX = 600;

/**
 * Counts a `/og/profile-recap/summary` read that www signed, and returns true;
 * returns false for a read that is not provably www's, which the caller counts
 * by address like the image. Throws `RateLimitError` when a limit is spent.
 *
 * www reads the summary from its own server, so by address every visitor of
 * every recap page would share one bucket and one of them could spend it for
 * all. A signed read (`recap-summary-caller.ts`) is counted by the visitor www
 * saw instead, under a ceiling for www as a whole that a caller forging
 * visitors cannot pass. A read www could not put a visitor on shares one
 * smaller bucket.
 */
export async function admitSignedRecapSummaryRead(req: IncomingMessage): Promise<boolean> {
  const caller = verifyRecapSummaryCaller(req.headers[RECAP_SUMMARY_CALLER_HEADER]);
  if (!caller) {
    return false;
  }
  if (caller.visitorTag) {
    await checkRateLimitRedis(caller.visitorTag, 'og-recap-summary', VISITOR_MAX, WINDOW_MS);
    await checkRateLimitRedis('www', 'og-recap-summary-www', WWW_MAX, WINDOW_MS);
  } else {
    await checkRateLimitRedis('www', 'og-recap-summary-unattributed', UNATTRIBUTED_MAX, WINDOW_MS);
  }
  return true;
}
