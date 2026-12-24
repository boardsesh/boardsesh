#!/usr/bin/env node
/* eslint-disable no-console */
import 'dotenv/config';
import { Command } from 'commander';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';

import { auroraCredentials } from '@boardsesh/db/schema';
import { SyncRunner } from '../runner';
import {
  describeBacklogStatus,
  findUnmatchedClimbUuids,
  isKilterSkipReason,
  KILTER_SKIP_REASONS,
  loadBacklog,
  rejectSkips,
  unrejectSkips,
} from '../sync';
import { KILTER_BOARD_TYPE } from '../api/types';

const program = new Command();
program.name('kilter-sync').description('Kilter Grips sync utility (Keycloak + PowerSync + REST)').version('1.0.0');

function getDatabaseUrl(): string {
  const connectionString = process.env.DATABASE_URL || process.env.DB_URL;
  if (!connectionString) {
    console.error('DATABASE_URL or DB_URL is required');
    process.exit(1);
  }
  return connectionString;
}

function parseLayoutUuids(layouts: string | undefined): string[] | undefined {
  return layouts
    ? layouts
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
    : undefined;
}

program
  .command('list')
  .description('List all users with kilter credentials')
  .action(async () => {
    const connectionString = getDatabaseUrl();
    const client = postgres(connectionString, { max: 1, prepare: false });
    try {
      const db = drizzle(client);
      const rows = await db
        .select({
          userId: auroraCredentials.userId,
          syncStatus: auroraCredentials.syncStatus,
          syncError: auroraCredentials.syncError,
          lastSyncAt: auroraCredentials.lastSyncAt,
        })
        .from(auroraCredentials)
        .where(eq(auroraCredentials.boardType, KILTER_BOARD_TYPE));

      if (rows.length === 0) {
        console.log('No kilter credentials found.');
        return;
      }
      console.log(`${rows.length} kilter credential(s):`);
      for (const row of rows) {
        const lastSync = row.lastSyncAt ? row.lastSyncAt.toISOString() : 'never';
        const resolveStatusMark = () => {
          if (row.syncStatus === 'active') {
            return '✓' as const;
          }
          if (row.syncStatus === 'expired') {
            return '↻' as const;
          }
          if (row.syncStatus === 'error') {
            return '✗' as const;
          }
          return '○' as const;
        };
        const statusMark = resolveStatusMark();
        const err = row.syncError ? ` — ${row.syncError}` : '';
        console.log(`  ${statusMark} ${row.userId.padEnd(36)} ${(row.syncStatus ?? '').padEnd(8)} ${lastSync}${err}`);
      }
    } finally {
      await client.end({ timeout: 5 });
    }
  });

program
  .command('user <userId>')
  .description('Force a kilter sync for one user (CLI escape hatch)')
  .action(async (userId: string) => {
    const runner = new SyncRunner({ onLog: (m) => console.info(m) });
    try {
      await runner.syncUser(userId);
      console.log(`✓ synced ${userId}`);
    } catch (err) {
      console.error(`✗ ${userId} failed:`, err instanceof Error ? err.message : err);
      process.exitCode = 1;
    } finally {
      await runner.stop();
    }
  });

program
  .command('catalog')
  .description('Sync the public climb catalog (Flow A) into board_climbs / board_climb_stats')
  .option('--user <userId>', 'use this linked user’s stored Kilter credential (refresh grant)')
  .option('--mode <mode>', 'catalog mode: full, incremental, or auto (default: full)', 'full')
  .option('--layouts <uuids>', 'comma-separated product_layout_uuids to sync (default: all listed)')
  .option('--apply-deletions', 'apply /delteduuids reconciliation (default: report only)')
  .option('--delete-batch-limit <n>', 'max deletion changes to apply per run (default: 500)')
  .option('--suppress-notifications', 'skip setter-follow notifications (use for the first bulk ingest)')
  .option('-v, --verbose', 'verbose per-layout logging')
  .action(
    async (opts: {
      user?: string;
      mode?: string;
      layouts?: string;
      applyDeletions?: boolean;
      deleteBatchLimit?: string;
      suppressNotifications?: boolean;
      verbose?: boolean;
    }) => {
      const runner = new SyncRunner({ onLog: (m) => (opts.verbose ? console.info(m) : undefined) });
      try {
        let tokenProvider;
        if (opts.user) {
          tokenProvider = await runner.buildUserTokenProvider(opts.user);
        } else if (process.env.KILTER_TEST_USERNAME && process.env.KILTER_TEST_PASSWORD) {
          // Local-validation only: ROPC password grant. Production always uses --user.
          tokenProvider = runner.buildPasswordTokenProvider(
            process.env.KILTER_TEST_USERNAME,
            process.env.KILTER_TEST_PASSWORD,
          );
        } else {
          console.error(
            'No token source: pass --user <id> for a linked account, or set KILTER_TEST_USERNAME/KILTER_TEST_PASSWORD for local testing.',
          );
          process.exitCode = 1;
          return;
        }
        const mode = opts.mode ?? 'full';
        if (mode !== 'full' && mode !== 'auto' && mode !== 'incremental') {
          console.error('--mode must be full, incremental, or auto');
          process.exitCode = 1;
          return;
        }
        const layoutUuids = parseLayoutUuids(opts.layouts);
        const deleteBatchLimit = opts.deleteBatchLimit != null ? Number(opts.deleteBatchLimit) : undefined;
        if (deleteBatchLimit != null && (!Number.isInteger(deleteBatchLimit) || deleteBatchLimit <= 0)) {
          console.error('--delete-batch-limit must be a positive integer');
          process.exitCode = 1;
          return;
        }
        const summary = await runner.runCatalogSync(tokenProvider, {
          mode,
          applyDeletions: opts.applyDeletions,
          deleteBatchLimit,
          layoutUuids,
          suppressNotifications: opts.suppressNotifications,
        });
        console.log('✓ catalog sync complete:', JSON.stringify(summary, null, 2));
      } catch (err) {
        console.error('✗ catalog sync failed:', err instanceof Error ? err.message : err);
        process.exitCode = 1;
      } finally {
        await runner.stop();
      }
    },
  );

program
  .command('repair-stats')
  .description('Repair Kilter catalog stats after deduping repeated Grips layout stat rows')
  .requiredOption('--user <userId>', 'use this linked user’s stored Kilter credential (refresh grant)')
  .option('--layouts <uuids>', 'comma-separated product_layout_uuids to repair (default: all listed)')
  .option('--apply', 'write repaired upstream_ascensionist_count and ascensionist_count values (default: dry-run)')
  .action(async (opts: { user: string; layouts?: string; apply?: boolean }) => {
    const runner = new SyncRunner({ onLog: (message) => console.info(message) });
    try {
      const tokenProvider = await runner.buildUserTokenProvider(opts.user);
      const summary = await runner.repairCatalogStats(tokenProvider, {
        apply: opts.apply,
        layoutUuids: parseLayoutUuids(opts.layouts),
      });
      const mode = opts.apply ? 'applied' : 'dry-run';
      console.log(`✓ Kilter stats repair ${mode}:`, JSON.stringify(summary, null, 2));
    } catch (err) {
      console.error('✗ Kilter stats repair failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    } finally {
      await runner.stop();
    }
  });

const backlogCommand = program
  .command('backlog')
  .description('Report climbs the catalog sync could not ingest (board_climb_ingest_skips)')
  .option('--reason <reason>', `filter to one reason: ${KILTER_SKIP_REASONS.join(' | ')}`)
  .option('--limit <n>', 'maximum rows to print (default 50)', '50')
  .option('--include-resolved', 'also show climbs a later run recovered')
  .option('--include-rejected', 'also show climbs an operator rejected')
  .option('--raw', 'print each climb’s verbatim upstream hold string')
  .action(
    async (opts: {
      reason?: string;
      limit: string;
      includeResolved?: boolean;
      includeRejected?: boolean;
      raw?: boolean;
    }) => {
      const limit = Number(opts.limit);
      if (!Number.isInteger(limit) || limit <= 0) {
        console.error(`Invalid --limit value: ${opts.limit}. Expected a positive integer.`);
        process.exitCode = 1;
        return;
      }
      // Reject a typo outright — filtering on an unknown reason would otherwise
      // print "nothing skipped", which is exactly the wrong answer to get wrong.
      if (opts.reason !== undefined && !isKilterSkipReason(opts.reason)) {
        console.error(`Unknown --reason "${opts.reason}". Expected one of: ${KILTER_SKIP_REASONS.join(', ')}.`);
        process.exitCode = 1;
        return;
      }
      const client = postgres(getDatabaseUrl(), { max: 1, prepare: false });
      try {
        const rows = await loadBacklog(drizzle(client), {
          boardType: KILTER_BOARD_TYPE,
          reason: opts.reason,
          limit,
          includeResolved: opts.includeResolved ?? false,
          includeRejected: opts.includeRejected ?? false,
        });
        if (rows.length === 0) {
          console.log('No unmapped climbs recorded. Nothing is being silently dropped.');
          return;
        }
        const counts = new Map<string, number>();
        for (const row of rows) {
          counts.set(row.reason, (counts.get(row.reason) ?? 0) + 1);
        }
        console.log(
          `${rows.length} climb(s): ${[...counts].map(([reason, count]) => `${count} ${reason}`).join(', ')}`,
        );
        for (const row of rows) {
          const status = describeBacklogStatus(row);
          console.log(
            `  ${row.climbUuid}  ${row.reason}${row.detail ? ` (${row.detail})` : ''}  frames=${row.framesCount ?? '?'}  layout=${row.layoutId ?? '?'}/${row.sourceLayoutUuid ?? '?'}  ${status}`,
          );
          console.log(`      ${row.climbName ?? '(unnamed)'} — ${row.setterUsername ?? 'unknown setter'}`);
          if (opts.raw) {
            console.log(`      ${row.rawHolds}`);
          }
        }
      } catch (err) {
        console.error('✗ Failed to read the ingest backlog:', err instanceof Error ? err.message : err);
        process.exitCode = 1;
      } finally {
        await client.end();
      }
    },
  );

/** A uuid that matched no row is a typo, not a no-op — say so and fail. */
function reportUnmatchedClimbUuids(requestedUuids: string[], matchedUuids: string[]): void {
  const unmatchedUuids = findUnmatchedClimbUuids(requestedUuids, matchedUuids);
  if (unmatchedUuids.length === 0) {
    return;
  }
  console.error(`No backlog row for: ${unmatchedUuids.join(', ')}`);
  process.exitCode = 1;
}

backlogCommand
  .command('reject <climbUuids...>')
  .description('Write climbs off so they drop out of the open backlog (nothing is deleted)')
  // --note, not --reason: the parent `backlog` command already uses --reason for
  // the skip-reason filter, so reusing that name here would read as the filter.
  .requiredOption('--note <text>', 'why these climbs are being written off (stored on the row)')
  .action(async (climbUuids: string[], opts: { note: string }) => {
    const client = postgres(getDatabaseUrl(), { max: 1, prepare: false });
    try {
      const matchedUuids = await rejectSkips(drizzle(client), KILTER_BOARD_TYPE, climbUuids, opts.note);
      console.log(
        `Rejected ${matchedUuids.length} climb(s)${matchedUuids.length > 0 ? `: ${matchedUuids.join(', ')}` : ''}`,
      );
      reportUnmatchedClimbUuids(climbUuids, matchedUuids);
    } catch (err) {
      console.error('✗ Failed to reject backlog rows:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    } finally {
      await client.end();
    }
  });

backlogCommand
  .command('unreject <climbUuids...>')
  .description('Undo a rejection, putting the climbs back in the open backlog')
  .action(async (climbUuids: string[]) => {
    const client = postgres(getDatabaseUrl(), { max: 1, prepare: false });
    try {
      const matchedUuids = await unrejectSkips(drizzle(client), KILTER_BOARD_TYPE, climbUuids);
      console.log(
        `Un-rejected ${matchedUuids.length} climb(s)${matchedUuids.length > 0 ? `: ${matchedUuids.join(', ')}` : ''}`,
      );
      reportUnmatchedClimbUuids(climbUuids, matchedUuids);
    } catch (err) {
      console.error('✗ Failed to un-reject backlog rows:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    } finally {
      await client.end();
    }
  });

program
  .command('locations')
  .description('Sync public Kilter gym and wall locations into gyms / user_boards')
  .option('--user <userId>', 'use this linked user’s stored Kilter credential (refresh grant)')
  .option('--skip-if-missing-credentials', 'exit successfully when no token source is configured')
  .option('-v, --verbose', 'verbose logging')
  .action(async (opts: { user?: string; skipIfMissingCredentials?: boolean; verbose?: boolean }) => {
    const runner = new SyncRunner({ onLog: (message) => (opts.verbose ? console.info(message) : undefined) });
    try {
      let tokenProvider;
      if (opts.user) {
        tokenProvider = await runner.buildUserTokenProvider(opts.user);
      } else if (process.env.KILTER_TEST_USERNAME && process.env.KILTER_TEST_PASSWORD) {
        tokenProvider = runner.buildPasswordTokenProvider(
          process.env.KILTER_TEST_USERNAME,
          process.env.KILTER_TEST_PASSWORD,
        );
      } else {
        if (opts.skipIfMissingCredentials) {
          console.log(
            'Skipping Kilter location sync: no --user or KILTER_TEST_USERNAME/KILTER_TEST_PASSWORD configured.',
          );
          return;
        }
        console.error(
          'No token source: pass --user <id> for a linked account, or set KILTER_TEST_USERNAME/KILTER_TEST_PASSWORD for local testing.',
        );
        process.exitCode = 1;
        return;
      }
      const summary = await runner.runLocationSync(tokenProvider);
      console.log('✓ Kilter location sync complete:', JSON.stringify(summary, null, 2));
    } catch (err) {
      console.error('✗ Kilter location sync failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    } finally {
      await runner.stop();
    }
  });

program
  .command('daemon')
  .description('Run the kilter sync daemon — one user per cycle, quiet hours, infinite loop')
  .action(async () => {
    const runner = new SyncRunner({ onLog: (m) => console.info(m) });
    const handle = (signal: string) => () => {
      console.log(`Received ${signal}, stopping…`);
      runner.stop().catch((err) => {
        console.error(err);
        process.exit(1);
      });
    };
    process.on('SIGINT', handle('SIGINT'));
    process.on('SIGTERM', handle('SIGTERM'));

    try {
      await runner.runDaemon();
    } catch (err) {
      console.error('Daemon exited with error:', err);
      process.exitCode = 1;
    } finally {
      await runner.stop();
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err);
  process.exit(1);
});
