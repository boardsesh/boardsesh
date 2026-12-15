import { sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { tickMutations } from '../../graphql/resolvers/ticks/mutations';

/** `USER_TICK_MUTATION_LOCK_SEED` in packages/db/src/queries/ticks/user-tick-mutation-lock.ts. */
const USER_TICK_LOCK_SEED = 0x5449434b;

type Executor = (query: unknown) => Promise<unknown>;
type TransactionRunner = (work: (tx: object) => Promise<unknown>, config?: unknown) => Promise<unknown>;

/** The literal SQL text of a drizzle `sql` template, without its parameters. */
function sqlText(query: unknown): string {
  const chunks = (query as { queryChunks?: Array<{ value?: unknown }> }).queryChunks ?? [];
  return chunks.map((chunk) => (Array.isArray(chunk.value) ? chunk.value.join('') : '')).join('');
}

/**
 * Wrap a database handle so the first transaction that takes the per-user tick lock
 * stops right after it holds the lock, until `release` is called. Lets a test land a
 * concurrent write while an importer is mid-transaction.
 */
export function pausingAtTickLock<Handle extends object>(database: Handle) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let signalHeld!: () => void;
  const lockHeld = new Promise<void>((resolve) => {
    signalHeld = resolve;
  });
  let paused = false;

  const wrapTransaction = (tx: object): object =>
    new Proxy(tx, {
      get(target, property, receiver) {
        const member: unknown = Reflect.get(target, property, receiver);
        if (property !== 'execute' || typeof member !== 'function') {
          return member;
        }
        const execute = member as Executor;
        return async (query: unknown) => {
          const result = await execute.call(target, query);
          if (!paused && sqlText(query).includes('pg_advisory_xact_lock(hashtextextended(')) {
            paused = true;
            signalHeld();
            await released;
          }
          return result;
        };
      },
    });

  const handle = new Proxy(database, {
    get(target, property, receiver) {
      const member: unknown = Reflect.get(target, property, receiver);
      if (property !== 'transaction' || typeof member !== 'function') {
        return member;
      }
      const transaction = member as TransactionRunner;
      return (work: (tx: object) => Promise<unknown>, config?: unknown) =>
        transaction.call(target, (tx: object) => work(wrapTransaction(tx)), config);
    },
  });

  return { handle, lockHeld, release };
}

/** Wait until some backend is queued on this climber's tick lock. */
export async function waitForTickLockWaiter(userId: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const rows = await db.execute<{ waiting: number }>(sql`
      SELECT count(*)::int AS waiting FROM pg_locks
      WHERE locktype = 'advisory' AND NOT granted AND objsubid = 1
        AND ((classid::bigint << 32) | objid::bigint) = hashtextextended(${userId}, ${USER_TICK_LOCK_SEED}::bigint)
    `);
    if (Array.from(rows)[0]?.waiting > 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`nothing queued on the tick lock for ${userId}`);
}

export async function settlesWithin<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`still blocked after ${milliseconds} ms`)), milliseconds);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Log a send through the live `saveTick` resolver, as the app does. */
export function saveLiveTick(userId: string, boardType: string, climbUuid: string, climbedAtMs: number) {
  return tickMutations.saveTick(
    null,
    {
      input: {
        boardType,
        climbUuid,
        angle: 40,
        isMirror: false,
        status: 'send',
        attemptCount: 1,
        isBenchmark: false,
        comment: '',
        climbedAt: new Date(climbedAtMs).toISOString(),
      },
    },
    { connectionId: 'tick-lock-contention', isAuthenticated: true, userId },
  );
}
