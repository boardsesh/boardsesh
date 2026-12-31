import { sql } from 'drizzle-orm';
import { setSerialPlan } from '../queries/util/serial-plan';
import type { JobDatabase, JobRunOptions, JobTransact } from './types';

/**
 * A worker role runs one job at a time and its heartbeat keeps landing while a
 * read hangs, so an unbounded read holds up every other job until the lease
 * ends. These two put a limit on each statement.
 */

/** Longer than any read here should take, cold cache included. */
const READ_TIMEOUT_SECONDS = 300;
/** Inside a 300 s heartbeat window, so a stuck write fails while the attempt can still report it. */
const WRITE_TIMEOUT_SECONDS = 200;
/** How long after the server's limit we stop waiting for its answer: the connection is dead then. */
const DEAD_CONNECTION_GRACE_SECONDS = 30;

function setStatementTimeout(transaction: JobDatabase, seconds: number): Promise<unknown> {
  return transaction.execute(sql`SELECT set_config('statement_timeout', ${`${seconds}s`}, true)`);
}

/**
 * Run a read in its own transaction, without parallel workers. Rejects as soon
 * as `signal` aborts, and when nothing came back in time. The server ends the
 * abandoned statement at its own limit.
 */
export async function boundedRead<Result>(
  { db, signal }: Pick<JobRunOptions, 'db' | 'signal'>,
  read: (transaction: JobDatabase) => Promise<Result>,
): Promise<Result> {
  signal.throwIfAborted();
  const overdue = AbortSignal.timeout((READ_TIMEOUT_SECONDS + DEAD_CONNECTION_GRACE_SECONDS) * 1000);
  const stop = AbortSignal.any([signal, overdue]);
  let onAbort = () => {};
  const stopped = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(stop.reason);
    stop.addEventListener('abort', onAbort, { once: true });
  });
  const answer = db.transaction(async (transaction) => {
    await setSerialPlan(transaction);
    await setStatementTimeout(transaction, READ_TIMEOUT_SECONDS);
    return read(transaction);
  });
  try {
    return await Promise.race([answer, stopped]);
  } finally {
    stop.removeEventListener('abort', onAbort);
  }
}

/** Run one write batch through `transact`. */
export function boundedWrite<Result>(
  { signal, transact }: { signal: AbortSignal; transact: JobTransact },
  write: (transaction: JobDatabase) => Promise<Result>,
): Promise<Result> {
  signal.throwIfAborted();
  return transact(async (transaction) => {
    await setStatementTimeout(transaction, WRITE_TIMEOUT_SECONDS);
    return write(transaction);
  });
}
