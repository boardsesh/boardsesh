import { randomUUID } from 'node:crypto';
import { and, eq, getTableColumns, isNotNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { kilterCatalogControl, kilterCatalogLayouts } from '@boardsesh/db/schema';
import { CredentialLeaseLostError } from '@boardsesh/db/queries';

type CatalogDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
export type CatalogControlWrite = <Result>(callback: (transaction: CatalogDb) => Promise<Result>) => Promise<Result>;
/** One Kilter product layout, with the board layout its climbs belong to. */
export type CatalogLayoutDefinition = Omit<typeof kilterCatalogLayouts.$inferSelect, 'updatedAt'>;

export const CATALOG_WRITER_LEASE_MS = 120_000;
const CATALOG_WRITER_HEARTBEAT_MS = 30_000;
const WRITER_KEY = 'catalog';

/** Also recognized by existing importer stop/fence handling. */
export class CatalogWriterLeaseLostError extends CredentialLeaseLostError {
  constructor() {
    super();
    this.name = 'CatalogWriterLeaseLostError';
    this.message = 'The Kilter catalog writer lease is held by another run or expired';
  }
}

const controlRow = eq(kilterCatalogControl.key, WRITER_KEY);

/** What an incremental refresh builds on: the last full import that finished. */
export type CatalogCoverage = { baselineCompletedAt: Date; confirmedThrough: Date; mappingVersion: string };
export type CatalogProgress = { baselineStartedAt: Date | null; coverage: CatalogCoverage | null };

export async function readCatalogProgress(db: CatalogDb): Promise<CatalogProgress> {
  const control = (await db.select().from(kilterCatalogControl).where(controlRow)).at(0);
  const { baselineCompletedAt, confirmedThrough, mappingVersion } = control ?? {};
  return {
    baselineStartedAt: control?.baselineStartedAt ?? null,
    coverage:
      baselineCompletedAt && confirmedThrough && mappingVersion
        ? { baselineCompletedAt, confirmedThrough, mappingVersion }
        : null,
  };
}

export async function readStoredLayouts(db: CatalogDb): Promise<CatalogLayoutDefinition[]> {
  const { updatedAt: _updatedAt, ...columns } = getTableColumns(kilterCatalogLayouts);
  return db.select(columns).from(kilterCatalogLayouts).orderBy(kilterCatalogLayouts.layoutUuid);
}

/** Only the start: an import that stops half way leaves the previous coverage in use. */
export async function recordBaselineStart(write: CatalogControlWrite, startedAt: Date): Promise<void> {
  await write(async (transaction) => {
    await transaction.update(kilterCatalogControl).set({ baselineStartedAt: startedAt }).where(controlRow);
  });
}

/** The last write of a full import: its layouts and its coverage, together. */
export async function publishBaseline(
  write: CatalogControlWrite,
  baseline: { layouts: CatalogLayoutDefinition[]; mappingVersion: string; confirmedThrough: Date },
): Promise<void> {
  await write(async (transaction) => {
    if (baseline.layouts.length > 0) {
      await transaction
        .insert(kilterCatalogLayouts)
        .values(baseline.layouts)
        .onConflictDoUpdate({
          target: kilterCatalogLayouts.layoutUuid,
          set: {
            layoutId: sql`excluded.layout_id`,
            productName: sql`excluded.product_name`,
            edgeLeft: sql`excluded.edge_left`,
            edgeRight: sql`excluded.edge_right`,
            edgeBottom: sql`excluded.edge_bottom`,
            edgeTop: sql`excluded.edge_top`,
            isListed: sql`excluded.is_listed`,
            updatedAt: sql`clock_timestamp()`,
          },
        });
    }
    await transaction
      .update(kilterCatalogControl)
      .set({
        baselineCompletedAt: sql`clock_timestamp()`,
        confirmedThrough: baseline.confirmedThrough,
        mappingVersion: baseline.mappingVersion,
      })
      .where(controlRow);
  });
}

/** The last write of an incremental refresh. Never moves backward. */
export async function advanceCheckpoint(write: CatalogControlWrite, confirmedThrough: Date): Promise<void> {
  const confirmedIso = confirmedThrough.toISOString();
  await write(async (transaction) => {
    await transaction
      .update(kilterCatalogControl)
      .set({
        confirmedThrough: sql`GREATEST(${kilterCatalogControl.confirmedThrough}, ${confirmedIso}::timestamptz)`,
      })
      .where(and(controlRow, isNotNull(kilterCatalogControl.baselineCompletedAt)));
  });
}

/**
 * The attempt fence (when supplied) is always outermost. Updating this lease
 * takes an exclusive row lock, held through each bounded callback and final
 * expiry check. Takeover waits for that transaction and stale owners cannot
 * commit. A heartbeat keeps the lease alive during network reads.
 */
export async function withCatalogWriterLease<Result>(
  options: {
    db: CatalogDb;
    transaction?: CatalogControlWrite;
    signal?: AbortSignal;
    log?: (message: string) => void;
    /** Also the longest one write may take before it rolls back. */
    leaseMs?: number;
  },
  callback: (lease: { write: CatalogControlWrite; ownerId: string; signal: AbortSignal }) => Promise<Result>,
): Promise<Result> {
  const ownerId = randomUUID();
  const leaseUntil = sql`clock_timestamp() + ${options.leaseMs ?? CATALOG_WRITER_LEASE_MS} * interval '1 millisecond'`;
  const transact: CatalogControlWrite = options.transaction ?? ((work) => options.db.transaction(work));
  const leaseAbort = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, leaseAbort.signal]) : leaseAbort.signal;
  signal.throwIfAborted();
  await transact(async (transaction) => {
    const [claimed] = await transaction
      .insert(kilterCatalogControl)
      .values({
        key: WRITER_KEY,
        ownerId,
        leaseUntil,
      })
      .onConflictDoUpdate({
        target: kilterCatalogControl.key,
        set: {
          ownerId,
          leaseUntil,
        },
        setWhere: sql`${kilterCatalogControl.leaseUntil} <= clock_timestamp()`,
      })
      .returning({ ownerId: kilterCatalogControl.ownerId });
    if (!claimed) {
      throw new CatalogWriterLeaseLostError();
    }
  });

  const renew = async (transaction: CatalogDb): Promise<void> => {
    const [renewed] = await transaction
      .update(kilterCatalogControl)
      .set({ leaseUntil })
      .where(
        and(
          eq(kilterCatalogControl.key, WRITER_KEY),
          eq(kilterCatalogControl.ownerId, ownerId),
          sql`${kilterCatalogControl.leaseUntil} > clock_timestamp()`,
        ),
      )
      .returning({ ownerId: kilterCatalogControl.ownerId });
    if (!renewed) {
      throw new CatalogWriterLeaseLostError();
    }
  };

  const write: CatalogControlWrite = (work) =>
    transact(async (transaction) => {
      signal.throwIfAborted();
      await renew(transaction);
      const result = await work(transaction);
      signal.throwIfAborted();
      // A slow callback cannot commit after its renewed TTL elapsed. Retake
      // neither the lease nor the worker fence: the whole batch rolls back.
      await renew(transaction);
      return result;
    });

  const heartbeat: { pending: Promise<void> | null } = { pending: null };
  const timer = setInterval(() => {
    if (heartbeat.pending) {
      return;
    }
    heartbeat.pending = transact(renew)
      .catch((error: unknown) => leaseAbort.abort(error))
      .finally(() => {
        heartbeat.pending = null;
      });
  }, CATALOG_WRITER_HEARTBEAT_MS);
  timer.unref();
  try {
    const result = await callback({ write, ownerId, signal });
    signal.throwIfAborted();
    return result;
  } finally {
    clearInterval(timer);
    if (heartbeat.pending) {
      await heartbeat.pending;
    }
    // Releasing a stale owner never touches a replacement. Use a fresh ordinary
    // transaction: cancellation/attempt loss must not strand a healthy TTL.
    try {
      await options.db
        .update(kilterCatalogControl)
        .set({ leaseUntil: sql`clock_timestamp()` })
        .where(and(eq(kilterCatalogControl.key, WRITER_KEY), eq(kilterCatalogControl.ownerId, ownerId)));
    } catch (error) {
      // The TTL still releases this owner. Preserve the original provider error
      // (especially Retry-After) or successful result for its caller.
      options.log?.(`[kilter-catalog] lease release failed; waiting for expiry: ${String(error)}`);
    }
  }
}
