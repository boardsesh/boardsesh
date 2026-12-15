/**
 * Unfreeze the provider edit guards on ticks the 2026-09-07 inferred-session
 * assignment bumped. Simulates by default; --apply writes.
 *
 * Before migration 0374 a session_id-only change bumped updated_at, and the Aurora and
 * Kilter guards read `updated_at > *_synced_at` as a local edit. About 386k synced
 * ticks were assigned to inferred sessions on 2026-09-07 and have refused every
 * upstream correction since. This script sets their edited_at to the lowest non-null
 * *_synced_at, so COALESCE(edited_at, updated_at) no longer reads as an edit.
 *
 * A tick is repaired only when all of these hold:
 * - it came from a provider (origin is not 'native'). Push-back never sends a later
 *   Boardsesh edit upstream, so on a native tick "edited since sync" may be true, and
 *   it is the only thing that keeps an older upstream copy off the climber's edit;
 * - COALESCE(edited_at, updated_at) is inside the assignment window below;
 * - it reads as edited by the Aurora guard, the Kilter guard or both;
 * - it equals, to the microsecond, the created_at of an inferred session owned by the
 *   same climber. Both are that transaction's NOW(), so the bump and the session came
 *   from one reconcile. A later real edit moves the time off that instant.
 *
 * It never writes updated_at or *_synced_at. The write runs under
 * `SET LOCAL boardsesh.tick_edited_at_repair = 'on'`, which 0374's triggers honour: the
 * value sticks, updated_at stays put, phones re-pull nothing and no logbook_changes row
 * is written. Each batch is one short transaction holding the climber's tick mutation
 * lock. A repaired tick no longer matches, so re-running is safe and resumes by itself.
 *
 * --apply lists every repaired tick, with its old and new edited_at, in --undo-file
 * (default: a timestamped CSV in the working directory). The file is created before
 * anything is written, and each batch is appended and flushed before it commits, so the
 * list is never short. --undo <file> puts the old values back on ticks that still hold
 * the repaired one. See docs/data/inferred-sessions-backfill.md#repairing-frozen-edit-guards.
 *
 * From /app/packages/backend in the backend image:
 * node --import tsx src/scripts/repair-tick-edited-at.ts --user <id>
 * node --import tsx src/scripts/repair-tick-edited-at.ts --user <id> --apply
 * node --import tsx src/scripts/repair-tick-edited-at.ts --undo <file> --apply
 */

import { and, asc, between, eq, exists, gt, gte, inArray, isNotNull, ne, or, sql, type SQL } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { acquireUserTickMutationLock, tickEditedAt } from '@boardsesh/db/queries';
import { closePool } from '@boardsesh/db/client';
import { closeSync, fsyncSync, openSync, writeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { db } from '../db/client';
import { logger } from '../utils/logger';
import { UNDO_HEADER, undoLine, undoRepair } from './repair-tick-edited-at-undo';

const LOG = '[repair-tick-edited-at]';

/**
 * The assignment window, UTC (`timestamp without time zone`). It opens at the Railway
 * backup taken before the backfill (2026-09-06T23:16:54Z) and closes after the last
 * assignment, which landed between 02:00 and 05:00.
 */
export const REPAIR_WINDOW_START = '2026-09-06 23:16:00';
export const REPAIR_WINDOW_END = '2026-09-07 06:00:00';

/** Read-only fleet scans (counts, climber list) get longer than the pool's statement timeout. */
const SCAN_STATEMENT_TIMEOUT = '5min';

export type Options = {
  apply: boolean;
  userId: string | null;
  limit: number | null;
  resumeFrom: string | null;
  batchSize: number;
  delayMs: number;
  progressEvery: number;
  /** Where a repair --apply lists what it changed. */
  undoFile: string;
  /** A list from an earlier --apply to put back. */
  undoFrom: string | null;
};

const defaultUndoFile = () => `tick-edited-at-repair-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;

export function parseArgs(argv: string[]): Options {
  const flags = new Map<string, string>();
  const switches = new Set(['--apply', '--simulate']);
  const parameters = new Set([
    '--user',
    '--limit',
    '--resume-from',
    '--batch-size',
    '--delay-ms',
    '--progress-every',
    '--undo-file',
    '--undo',
  ]);
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flags.has(flag)) {
      throw new Error(`Duplicate option: ${flag}`);
    }
    if (switches.has(flag)) {
      flags.set(flag, 'true');
    } else if (parameters.has(flag)) {
      const argument = argv[++index];
      if (!argument || argument.startsWith('--')) {
        throw new Error(`${flag} requires a value`);
      }
      flags.set(flag, argument);
    } else {
      throw new Error(`Unknown option: ${flag}`);
    }
  }
  if (flags.has('--apply') && flags.has('--simulate')) {
    throw new Error('--apply and --simulate are mutually exclusive');
  }
  if (flags.has('--user') && flags.has('--resume-from')) {
    throw new Error('--user and --resume-from are mutually exclusive');
  }
  if (flags.has('--user') && flags.has('--limit')) {
    throw new Error('--user and --limit are mutually exclusive');
  }
  if (flags.has('--undo-file') && (!flags.has('--apply') || flags.has('--undo'))) {
    throw new Error('--undo-file only goes with a repair --apply');
  }
  if (flags.has('--undo') && ['--user', '--limit', '--resume-from'].some((flag) => flags.has(flag))) {
    throw new Error('--undo covers every climber in its file; drop --user, --limit and --resume-from');
  }
  const integer = (flag: string, fallback: number, minimum: number, maximum = 2147483647): number => {
    const argument = flags.get(flag);
    if (argument === undefined) {
      return fallback;
    }
    const parsed = Number(argument);
    if (!/^\d+$/.test(argument) || !Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
      throw new Error(`${flag} must be an integer between ${minimum} and ${maximum}`);
    }
    return parsed;
  };
  return {
    apply: flags.has('--apply'),
    userId: flags.get('--user') ?? null,
    limit: flags.has('--limit') ? integer('--limit', 0, 0) : null,
    resumeFrom: flags.get('--resume-from') ?? null,
    batchSize: integer('--batch-size', 500, 1, 5000),
    delayMs: integer('--delay-ms', 0, 0),
    progressEvery: integer('--progress-every', 25, 1),
    undoFile: flags.get('--undo-file') ?? defaultUndoFile(),
    undoFrom: flags.get('--undo') ?? null,
  };
}

const sleep = (ms: number) => (ms > 0 ? new Promise((done) => setTimeout(done, ms)) : Promise.resolve());

const ticks = dbSchema.boardseshTicks;
const sessions = dbSchema.boardSessions;
const editTime = tickEditedAt(ticks);
const auroraFrozen = and(isNotNull(ticks.auroraSyncedAt), gt(editTime, ticks.auroraSyncedAt)) as SQL;
const kilterFrozen = and(isNotNull(ticks.kilterSyncedAt), gt(editTime, ticks.kilterSyncedAt)) as SQL;

/** The repair signature. Every column reference resolves to the nearest boardsesh_ticks in scope. */
const repairable = and(
  ne(ticks.origin, 'native'),
  between(editTime, REPAIR_WINDOW_START, REPAIR_WINDOW_END),
  or(auroraFrozen, kilterFrozen),
  exists(
    db
      .select({ one: sql`1` })
      .from(sessions)
      .where(
        and(
          eq(sessions.createdByUserId, ticks.userId),
          eq(sessions.origin, 'inferred'),
          eq(sessions.createdAt, editTime),
        ),
      ),
  ),
) as SQL;

export type GuardCounts = {
  auroraFrozen: number;
  kilterFrozen: number;
  eitherFrozen: number;
  auroraRepairable: number;
  kilterRepairable: number;
  repairable: number;
};

const countWhere = (condition: SQL) => sql<number>`count(*) FILTER (WHERE ${condition})`.mapWith(Number);

/** Ticks each guard reads as edited, and how many of them carry the signature. */
export async function countGuards(userId: string | null): Promise<GuardCounts> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${SCAN_STATEMENT_TIMEOUT}'`));
      const [counts] = await tx
        .select({
          auroraFrozen: countWhere(auroraFrozen),
          kilterFrozen: countWhere(kilterFrozen),
          eitherFrozen: countWhere(or(auroraFrozen, kilterFrozen) as SQL),
          auroraRepairable: countWhere(and(repairable, auroraFrozen) as SQL),
          kilterRepairable: countWhere(and(repairable, kilterFrozen) as SQL),
          repairable: countWhere(repairable),
        })
        .from(ticks)
        .where(userId ? eq(ticks.userId, userId) : undefined);
      return counts;
    },
    { accessMode: 'read only', isolationLevel: 'repeatable read' },
  );
}

/** Climbers with at least one repairable tick, by id, so --resume-from has a stable order. */
async function climbersToRepair(options: Options): Promise<string[]> {
  if (options.userId) {
    return [options.userId];
  }
  return db.transaction(
    async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${SCAN_STATEMENT_TIMEOUT}'`));
      const query = tx
        .selectDistinct({ userId: ticks.userId })
        .from(ticks)
        .where(and(repairable, options.resumeFrom ? gte(ticks.userId, options.resumeFrom) : undefined))
        .orderBy(asc(ticks.userId));
      const rows = await (options.limit === null ? query : query.limit(options.limit));
      return rows.map((row) => row.userId);
    },
    { accessMode: 'read only', isolationLevel: 'repeatable read' },
  );
}

/**
 * Repair one climber in batches of `batchSize`, one transaction each. Each batch is
 * appended to `undoFd` and flushed before it commits. Returns the rows written.
 */
export async function repairClimber(userId: string, batchSize: number, undoFd: number, delayMs = 0): Promise<number> {
  let written = 0;
  for (;;) {
    const batch = await db.transaction(async (tx) => {
      await acquireUserTickMutationLock(tx, userId);
      await tx.execute(sql`SET LOCAL boardsesh.tick_edited_at_repair = 'on'`);
      // FOR UPDATE holds the old values steady until the UPDATE below.
      const before = await tx
        .select({ id: ticks.id, uuid: ticks.uuid, editedAt: ticks.editedAt })
        .from(ticks)
        .where(and(eq(ticks.userId, userId), repairable))
        .orderBy(asc(ticks.id))
        .limit(batchSize)
        .for('update');
      if (before.length === 0) {
        return 0;
      }
      // The signature is repeated so the UPDATE re-checks every row it writes.
      const rows = await tx
        .update(ticks)
        .set({ editedAt: sql`LEAST(${ticks.auroraSyncedAt}, ${ticks.kilterSyncedAt})` })
        .where(
          and(
            eq(ticks.userId, userId),
            inArray(
              ticks.id,
              before.map((row) => row.id),
            ),
            repairable,
          ),
        )
        .returning({
          id: ticks.id,
          editedAt: ticks.editedAt,
          stillFrozen: sql<boolean>`${or(auroraFrozen, kilterFrozen)}`,
        });
      // RETURNING sees the row after the triggers. If they did not keep the value
      // (0374 missing, setting ignored), roll back rather than loop on the same rows.
      if (rows.some((row) => row.stillFrozen || row.editedAt === null)) {
        throw new Error('edited_at did not stick; is migration 0374 deployed?');
      }
      const old = new Map(before.map((row) => [row.id, row]));
      const lines = rows.map((row) => {
        const { uuid, editedAt } = old.get(row.id)!;
        return undoLine({ id: String(row.id), uuid, oldEditedAt: editedAt, newEditedAt: row.editedAt!, userId });
      });
      writeSync(undoFd, lines.join(''));
      fsyncSync(undoFd);
      return rows.length;
    });
    written += batch;
    // Stop only on an empty batch. The re-check can drop a row from a full batch, and
    // a short batch then would leave this climber's later rows unrepaired.
    if (batch === 0) {
      return written;
    }
    await sleep(delayMs);
  }
}

function describeCounts(label: string, counts: GuardCounts): string {
  return (
    `${label}: Aurora guard ${counts.auroraFrozen} frozen (${counts.auroraRepairable} with the signature) · ` +
    `Kilter guard ${counts.kilterFrozen} frozen (${counts.kilterRepairable}) · ` +
    `either ${counts.eitherFrozen} (${counts.repairable})`
  );
}

export async function runRepair(options: Options): Promise<number> {
  if (options.undoFrom !== null) {
    return undoRepair(options.undoFrom, options);
  }
  // Create the undo list before anything is written: no list, no repair. 'wx' also
  // refuses to overwrite an earlier run's list.
  const undoFd = options.apply ? openSync(options.undoFile, 'wx') : null;
  try {
    return await repair(options, undoFd);
  } finally {
    if (undoFd !== null) {
      closeSync(undoFd);
    }
  }
}

async function repair(options: Options, undoFd: number | null): Promise<number> {
  const scope = options.userId ? `user=${options.userId}` : 'all climbers';
  logger.info(`${LOG} ${undoFd !== null ? 'APPLYING' : 'SIMULATING'} for ${scope}`);

  const before = await countGuards(options.userId);
  logger.info(describeCounts(`${LOG} before`, before));
  logger.info(
    `${LOG} projected after: Aurora guard ${before.auroraFrozen - before.auroraRepairable} · ` +
      `Kilter guard ${before.kilterFrozen - before.kilterRepairable} · ` +
      `either ${before.eitherFrozen - before.repairable}`,
  );

  const userIds = await climbersToRepair(options);
  logger.info(
    `${LOG} ${userIds.length} climber(s) to repair` +
      (options.resumeFrom ? ` resuming from ${options.resumeFrom}` : '') +
      (options.limit !== null ? ` (limited to ${options.limit})` : ''),
  );

  if (undoFd === null) {
    logger.info(`${LOG} simulation: nothing was written. Re-run with --apply to commit.`);
    return 0;
  }
  writeSync(undoFd, `${UNDO_HEADER}\n`);
  fsyncSync(undoFd);
  const undoPath = resolve(options.undoFile);
  logger.info(`${LOG} listing every change in ${undoPath}`);

  let processed = 0;
  let written = 0;
  let failed = 0;
  let firstFailedUserId: string | null = null;
  for (const userId of userIds) {
    try {
      written += await repairClimber(userId, options.batchSize, undoFd, options.delayMs);
    } catch (error) {
      failed++;
      firstFailedUserId ??= userId;
      logger.error(`${LOG} ${userId} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    processed++;
    if (processed % options.progressEvery === 0) {
      logger.info(
        `${LOG} ${processed}/${userIds.length} climbers · ${written} ticks repaired · ${failed} failed · last=${userId}`,
      );
    }
    await sleep(options.delayMs);
  }

  const after = await countGuards(options.userId);
  logger.info(`${LOG} done: ${processed} climber(s), ${written} tick(s) repaired, ${failed} failure(s)`);
  logger.info(describeCounts(`${LOG} after`, after));
  logger.info(`${LOG} undo list: ${undoPath}. Copy it off this container before the next deploy.`);
  if (failed > 0) {
    const recoveryScope = options.userId ? `--user ${options.userId}` : `--resume-from ${firstFailedUserId}`;
    const recoveryLimit = options.limit !== null ? ` --limit ${options.limit}` : '';
    logger.warn(`${LOG} retry with ${recoveryScope} --apply${recoveryLimit} --delay-ms ${options.delayMs}`);
  }
  return failed > 0 ? 1 : 0;
}

// Only when executed directly; the tests import this module.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  Promise.resolve()
    .then(() => runRepair(parseArgs(process.argv.slice(2))))
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      logger.error(`${LOG} fatal:`, error);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
