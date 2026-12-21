import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { logbookSyncSkips, userDeletedUpstreamTicks } from '@boardsesh/db/schema';

type CallKind =
  | 'select'
  | 'deleted-ids'
  | 'delete'
  | 'update'
  | 'insert'
  | 'execute'
  // Writes to logbook_sync_skips are tracked under their own kinds so the
  // quarantine (#3871) never inflates the tick-write counts the rest of this
  // suite asserts on.
  | 'skip-insert'
  | 'skip-delete'
  // A savepoint that rolled back — what keeps the caller's cross-table
  // transaction alive when a batched chunk write is refused.
  | 'rollback';
type CallRecord = { kind: CallKind; args: unknown[]; where?: unknown };
export type Row = Record<string, unknown>;

export function renderWhere(call: CallRecord) {
  return new PgDialect().sqlToQuery(call.where as SQL);
}

/** Everything a write carries, flattened, so a test can match a poison row in it. */
function writeFingerprint(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
}

/**
 * Hand-rolled Drizzle-tx shim, same philosophy as the kilter-sync suite: no
 * real DB, records every call, returns seeded SELECT results in order.
 *
 * `rejectTickWritesContaining` simulates Postgres refusing a statement: ANY
 * boardsesh_ticks write whose bound content mentions the marker throws, exactly
 * as a real constraint violation would — so a batched write covering the poison
 * row fails, and the row-by-row replay then fails only on that one row.
 */
export function createTx(
  opts: {
    selectResults?: Row[][];
    deletedIds?: string[];
    rejectTickWritesContaining?: string;
  } = {},
) {
  const calls: CallRecord[] = [];
  const selectResults = opts.selectResults ?? [];
  let selectIdx = 0;
  const insertValues: Row[][] = [];
  const skipRows: Row[] = [];
  const marker = opts.rejectTickWritesContaining;

  const refuseIfPoisoned = (fingerprint: string) => {
    if (marker !== undefined && fingerprint.includes(marker)) {
      const error = new Error(`null value in column "angle" violates not-null constraint (marker ${marker})`);
      Object.assign(error, { code: '23502' });
      throw error;
    }
  };

  const tx = {
    select(cols: unknown) {
      return {
        from: (table: unknown) => ({
          where: (cond: unknown) => {
            const isDeletedIds = table === userDeletedUpstreamTicks;
            calls.push({ kind: isDeletedIds ? 'deleted-ids' : 'select', args: [cols], where: cond });
            if (isDeletedIds) {
              return Promise.resolve((opts.deletedIds ?? []).map((upstreamId) => ({ upstreamId })));
            }
            return Promise.resolve(selectResults[selectIdx++] ?? []);
          },
        }),
      };
    },
    delete(table: unknown) {
      const isSkips = table === logbookSyncSkips;
      return {
        where: (cond: unknown) => {
          calls.push({ kind: isSkips ? 'skip-delete' : 'delete', args: [cond] });
          return Promise.resolve();
        },
      };
    },
    update(_t: unknown) {
      return {
        set: (setValues: Row) => ({
          where: (cond: unknown) => {
            calls.push({ kind: 'update', args: [setValues, cond] });
            return Promise.resolve();
          },
        }),
      };
    },
    insert(table: unknown) {
      const isSkips = table === logbookSyncSkips;
      return {
        values: (rows: Row[]) => {
          calls.push({ kind: isSkips ? 'skip-insert' : 'insert', args: [rows] });
          if (isSkips) {
            skipRows.push(...rows);
          } else {
            refuseIfPoisoned(writeFingerprint(rows));
            insertValues.push(rows);
          }
          // Thenable so both `await …values(rows)` and
          // `await …values(rows).onConflictDoUpdate(…)` work.
          const result = Promise.resolve();
          return Object.assign(result, { onConflictDoUpdate: (_cfg: unknown) => result });
        },
      };
    },
    execute(query: unknown) {
      calls.push({ kind: 'execute', args: [query] });
      refuseIfPoisoned(writeFingerprint(new PgDialect().sqlToQuery(query as SQL).params));
      return Promise.resolve([]);
    },
    /**
     * drizzle's nested transaction — a SAVEPOINT on postgres-js. On throw the
     * real driver issues ROLLBACK TO SAVEPOINT and rethrows, leaving the OUTER
     * transaction usable; that is precisely the property under test, so the
     * shim reproduces it rather than swallowing.
     */
    // `inner` is deliberately `unknown`: annotating it as `typeof tx` would make
    // tx self-referential (TS7022). Production casts the handle anyway.
    async transaction<T>(fn: (inner: unknown) => Promise<T>): Promise<T> {
      try {
        return await fn(tx);
      } catch (error) {
        calls.push({ kind: 'rollback', args: [error] });
        throw error;
      }
    },
  };

  return { tx, calls, insertValues, skipRows };
}

export function ascent(overrides: Row = {}): Row {
  return {
    uuid: 'aur-1',
    climb_uuid: 'climb-1',
    angle: 40,
    is_mirror: false,
    attempt_id: 2,
    bid_count: 3,
    quality: 3,
    difficulty: 20,
    is_benchmark: false,
    is_listed: true,
    comment: '',
    climbed_at: '2026-05-01 22:00:00',
    created_at: '2026-05-01 22:05:00',
    ...overrides,
  };
}

export function bid(overrides: Row = {}): Row {
  return {
    uuid: 'bid-1',
    climb_uuid: 'climb-2',
    angle: 25,
    is_mirror: false,
    bid_count: 2,
    comment: '',
    climbed_at: '2026-05-01 09:00:00',
    created_at: '2026-05-01 09:05:00',
    ...overrides,
  };
}
