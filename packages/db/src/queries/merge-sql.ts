import { sql, type SQLWrapper } from 'drizzle-orm';
import { executeRows } from '../client/index';

/** What the gym and board merges share. Not exported from `@boardsesh/db/queries`. */

type ExecuteDb = { execute(query: SQLWrapper | string): PromiseLike<unknown> };

const sqlList = (values: readonly (number | string)[]): SQLWrapper =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );

export const sqlNumberList = (values: readonly number[]): SQLWrapper => sqlList(values);
export const sqlTextList = (values: readonly string[]): SQLWrapper => sqlList(values);

/** For a statement that answers one row with a `count`. */
export async function executeCount(commandDb: ExecuteDb, query: SQLWrapper): Promise<number> {
  const [row] = await executeRows<{ count: number | string | null }>(commandDb, query);
  return Number(row?.count ?? 0);
}

/** Turns the vote count triggers off for the rest of the transaction, while a merge rebuilds the counts itself. */
export async function setVoteCountMaintenanceSkipped(commandDb: ExecuteDb, skipped: boolean): Promise<void> {
  await commandDb.execute(sql`SELECT set_config('boardsesh.skip_vote_counts', ${skipped ? 'on' : 'off'}, true)`);
}
