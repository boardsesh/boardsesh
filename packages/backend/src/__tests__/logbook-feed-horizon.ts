import { sql } from 'drizzle-orm';
import { db } from '../db/client';

/**
 * Wait until every write committed so far is below the logbook feed's horizon,
 * and return the fence transaction id it waited past.
 *
 * The horizon is cluster-wide. Other test files and sessions run transactions on
 * the same Postgres, so a feed read straight after a write can legitimately see
 * nothing yet.
 */
export async function waitForLogbookFeedHorizon(): Promise<string> {
  const [fence] = (await db.execute(sql`SELECT pg_current_xact_id()::text AS txid`)) as unknown as Array<{
    txid: string;
  }>;
  const deadline = Date.now() + 60_000;
  for (;;) {
    const [snapshot] = (await db.execute(
      sql`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS horizon`,
    )) as unknown as Array<{ horizon: string }>;
    if (BigInt(snapshot.horizon) > BigInt(fence.txid)) {
      return fence.txid;
    }
    if (Date.now() > deadline) {
      throw new Error(`Horizon stuck at ${snapshot.horizon}, waiting for ${fence.txid}`);
    }
    await new Promise((settle) => setTimeout(settle, 25));
  }
}
