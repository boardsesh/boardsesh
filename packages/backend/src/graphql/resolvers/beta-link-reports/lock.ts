import { sql } from 'drizzle-orm';
import type { DbTransaction } from '../../../db/after-commit';

const REPORTED_LINK_LOCK = 0x424c5250;

/**
 * One report, answer or new link at a time for this video, on whatever climb it is.
 *
 * - Reports become visible in the order of their ids. An admin answers everything up to
 *   the last one they saw, and without this a slower report could get in below it.
 * - An answer can take the video off every climb. A report from another climb then either
 *   gets its answer with it, or finds the video gone. So this is about the video alone,
 *   and a reporter looks for the link only once they have it.
 * - Somebody who adds the video while an admin takes it off is refused, or the answer finds
 *   their link (`describeNewBetaLink`).
 *
 * Take it before `lockAccounts`, and never call anything outside the database under it.
 */
export async function lockReportsOfVideo(tx: DbTransaction, videoIdentity: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${REPORTED_LINK_LOCK}, hashtext(${videoIdentity}))`);
}
