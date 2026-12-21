/**
 * Operator commands for the contribution points rebuild
 * (docs/product/contribution-points.md, "Rebuild runbook").
 *
 *   # What a rebuild would write, on the read-only standby. Counts only, never an id.
 *   DATABASE_URL="$BOARDSESH_READONLY_DATABASE_URL" \
 *     vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts dry-run
 *
 *   # Start the rebuild on the primary; the worker runs it from its next minute.
 *   vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts start [--plan-only]
 *
 *   # Where a rebuild stands.
 *   vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts status
 *
 * `dry-run` reads in one REPEATABLE READ READ ONLY transaction and refuses a
 * primary unless `--allow-primary` says otherwise. `start` only moves the
 * worker's rebuild cursor: the worker job, the one writer of the ledger, does
 * the work. `--plan-only` skips the facts backfill, for a planner change; it
 * is refused while a rebuild is `requested` or still walking the facts.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { closePool } from '@boardsesh/db/client';
import { db } from '../db/client';
import { dryRunContributionRebuild } from '../services/contribution-points/dry-run';
import { readContributionRebuild, startContributionRebuild } from '../services/contribution-points/rebuild';
import type { RebuildCursor } from '../services/contribution-points/rebuild-cursor';

const LOG_PREFIX = '[contribution-points-rebuild]';

export type RebuildCommand =
  | { action: 'dry-run'; allowPrimary: boolean }
  | { action: 'start'; planOnly: boolean }
  | { action: 'status' };

const FLAGS: Record<RebuildCommand['action'], readonly string[]> = {
  'dry-run': ['--allow-primary'],
  start: ['--plan-only'],
  status: [],
};

function isAction(candidate: string | undefined): candidate is RebuildCommand['action'] {
  return candidate !== undefined && Object.hasOwn(FLAGS, candidate);
}

export function parseRebuildArgs(argv: readonly string[]): RebuildCommand {
  const [action, ...flags] = argv;
  if (!isAction(action)) {
    throw new Error('Usage: contribution-points-rebuild.ts dry-run [--allow-primary] | start [--plan-only] | status');
  }
  for (const flag of flags) {
    if (!FLAGS[action].includes(flag) || flags.indexOf(flag) !== flags.lastIndexOf(flag)) {
      throw new Error(`Unknown or repeated option for ${action}: ${flag}`);
    }
  }
  switch (action) {
    case 'dry-run':
      return { action, allowPrimary: flags.includes('--allow-primary') };
    case 'start':
      return { action, planOnly: flags.includes('--plan-only') };
    default:
      return { action };
  }
}

export function describeRebuildCursor(cursor: RebuildCursor | null): string {
  if (cursor === null) {
    return 'no cursor yet: the worker has not run, and asks for a rebuild on its first run';
  }
  switch (cursor.state) {
    case 'idle':
      return 'idle: no rebuild wanted or running';
    case 'requested':
      return 'requested: waiting for `start`; no ledger rows are written meanwhile';
    default:
      return `running: ${cursor.phase} phase${cursor.after ? ' (past a position)' : ', from the start'}`;
  }
}

async function dryRun(allowPrimary: boolean): Promise<void> {
  const report = await db.transaction(
    async (transaction) => {
      const [session] = await transaction.execute<{ readOnly: string; standby: boolean }>(
        sql`SELECT current_setting('transaction_read_only') AS "readOnly", pg_is_in_recovery() AS standby`,
      );
      if (session?.readOnly !== 'on') {
        throw new Error('The transaction is not read only; nothing was planned.');
      }
      if (!session.standby && !allowPrimary) {
        throw new Error('That database is a primary. Use the read-only standby, or pass --allow-primary.');
      }
      return dryRunContributionRebuild(transaction, {
        onPage: (climbers) => process.stderr.write(`${LOG_PREFIX} planned ${climbers} climbers\n`),
      });
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

async function main(argv: readonly string[]): Promise<void> {
  const command = parseRebuildArgs(argv);
  if (command.action === 'dry-run') {
    await dryRun(command.allowPrimary);
    return;
  }
  if (command.action === 'start') {
    const status = await startContributionRebuild(db, { planOnly: command.planOnly });
    let outcome = status.started ? 'started' : 'not started';
    if (status.factsIncomplete) {
      outcome = 'not started, the facts are not complete; run `start` without --plan-only';
    }
    process.stdout.write(`${LOG_PREFIX} ${outcome}: ${describeRebuildCursor(status.cursor)}\n`);
    return;
  }
  process.stdout.write(`${LOG_PREFIX} ${describeRebuildCursor(await readContributionRebuild(db))}\n`);
}

// Only when executed directly; the tests import parseRebuildArgs.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2))
    .catch((error: unknown) => {
      process.stderr.write(`${LOG_PREFIX} ${error instanceof Error ? error.message : 'failed'}\n`);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
