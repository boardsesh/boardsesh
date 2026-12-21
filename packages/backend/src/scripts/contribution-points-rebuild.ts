/**
 * Operator commands for the contribution points rebuild
 * (docs/product/contribution-points.md, "Rebuild runbook").
 *
 *   # What a rebuild would write, on the read-only standby. Counts only, never an id.
 *   # `--baseline=<file>` sets the figures beside the karma reward model's
 *   # (dry-run-baseline.ts); the file stays outside this repository.
 *   DATABASE_URL="$BOARDSESH_READONLY_DATABASE_URL" \
 *     vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts dry-run [--baseline=<file>]
 *
 *   # Start the rebuild on the primary; the worker runs it from its next minute.
 *   # Sets the first referral cutoff when none is set (Route A) and prints it.
 *   vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts start [--plan-only]
 *
 *   # The ledger is already live: set the first referral cutoff and queue every
 *   # invite cohort (Route B). Refuses a cutoff that is already set.
 *   vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts referral-cutoff init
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
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { closePool } from '@boardsesh/db/client';
import { db } from '../db/client';
import { dryRunContributionRebuild } from '../services/contribution-points/dry-run';
import { parseScienceBaseline, type ScienceBaseline } from '../services/contribution-points/dry-run-baseline';
import { readContributionRebuild, startContributionRebuild } from '../services/contribution-points/rebuild';
import type { RebuildCursor } from '../services/contribution-points/rebuild-cursor';
import { databaseNow, initReferralCutoff } from '../services/contribution-points/referral-cutoff';

const LOG_PREFIX = '[contribution-points-rebuild]';

export type RebuildCommand =
  | { action: 'dry-run'; allowPrimary: boolean; baselinePath?: string }
  | { action: 'start'; planOnly: boolean }
  | { action: 'status' }
  | { action: 'referral-cutoff'; subcommand: 'init' };

const BASELINE_FLAG = '--baseline=';

const FLAGS: Record<RebuildCommand['action'], readonly string[]> = {
  'dry-run': ['--allow-primary', BASELINE_FLAG],
  start: ['--plan-only'],
  status: [],
  'referral-cutoff': ['init'],
};

const USAGE =
  'Usage: contribution-points-rebuild.ts dry-run [--allow-primary] [--baseline=<file>] | start [--plan-only] | status | referral-cutoff init';

function isAction(candidate: string | undefined): candidate is RebuildCommand['action'] {
  return candidate !== undefined && Object.hasOwn(FLAGS, candidate);
}

export function parseRebuildArgs(argv: readonly string[]): RebuildCommand {
  const [action, ...flags] = argv;
  if (!isAction(action)) {
    throw new Error(USAGE);
  }
  if (action === 'referral-cutoff') {
    if (flags.length !== 1 || flags[0] !== 'init') {
      throw new Error(USAGE);
    }
    return { action, subcommand: 'init' };
  }
  // A valued flag is named by its prefix: `--baseline=` for `--baseline=<file>`.
  const names = flags.map((flag) => (flag.startsWith(BASELINE_FLAG) ? BASELINE_FLAG : flag));
  for (const [index, name] of names.entries()) {
    if (!FLAGS[action].includes(name) || names.indexOf(name) !== names.lastIndexOf(name)) {
      throw new Error(`Unknown or repeated option for ${action}: ${flags[index]}`);
    }
  }
  switch (action) {
    case 'dry-run': {
      const baselinePath = flags.find((flag) => flag.startsWith(BASELINE_FLAG))?.slice(BASELINE_FLAG.length);
      if (baselinePath === '') {
        throw new Error('--baseline= needs a file');
      }
      return { action, allowPrimary: flags.includes('--allow-primary'), ...(baselinePath ? { baselinePath } : {}) };
    }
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

async function readBaseline(path: string): Promise<ScienceBaseline> {
  return parseScienceBaseline(JSON.parse(await readFile(path, 'utf8')));
}

async function dryRun(allowPrimary: boolean, baseline: ScienceBaseline | undefined): Promise<void> {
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
        baseline,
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
    const baseline = command.baselinePath ? await readBaseline(command.baselinePath) : undefined;
    await dryRun(command.allowPrimary, baseline);
    return;
  }
  if (command.action === 'start') {
    // The first referral cutoff comes from the database clock, not this machine's.
    const status = await startContributionRebuild(db, { planOnly: command.planOnly, now: await databaseNow(db) });
    let outcome = status.started ? 'started' : 'not started';
    if (status.factsIncomplete) {
      outcome = 'not started, the facts are not complete; run `start` without --plan-only';
    }
    process.stdout.write(`${LOG_PREFIX} ${outcome}: ${describeRebuildCursor(status.cursor)}\n`);
    if (status.referralCutoff) {
      const how = status.referralCutoffSet ? 'set by this start' : 'already set';
      process.stdout.write(`${LOG_PREFIX} referral cutoff ${status.referralCutoff.toISOString()} (${how})\n`);
    }
    return;
  }
  if (command.action === 'referral-cutoff') {
    const { cutoff, cohorts } = await initReferralCutoff(db, await databaseNow(db));
    process.stdout.write(`${LOG_PREFIX} referral cutoff set to ${cutoff.toISOString()}; ${cohorts} cohorts queued\n`);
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
