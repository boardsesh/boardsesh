/**
 * Reconcile one ambiguous Strava create after manually checking the recorded
 * athlete's activities. Never calls Strava or queues another create.
 *
 * vp exec tsx packages/backend/src/scripts/integration-export-admin.ts --export-id 42 --activity-id 123
 * vp exec tsx packages/backend/src/scripts/integration-export-admin.ts --export-id 42 --absent
 *
 * Both are dry runs. After verifying the destination and outcome, add
 * --athlete-id <recorded athlete> --apply. DATABASE_URL selects the database.
 */
import { pathToFileURL } from 'node:url';
import { and, eq, sql } from 'drizzle-orm';
import { closePool } from '@boardsesh/db/client';
import { readBackgroundJobQueueAttempt } from '@boardsesh/db/queries';
import { backgroundJobRuns, integrationCredentials, integrationExports } from '@boardsesh/db/schema';
import { db, type Database } from '../db/client';
import { getPostgresErrorCode } from '../utils/postgres-errors';

export const INTEGRATION_EXPORT_ADMIN_USAGE = `Usage:
  integration-export-admin.ts --export-id <id> (--activity-id <id> | --absent) [--athlete-id <id>] [--apply]
Without --apply nothing is written. Applying requires --athlete-id matching the recorded destination.
Manually verify that athlete's activity before linking an ID or confirming absence.`;

export class IntegrationExportAdminError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IntegrationExportAdminError';
  }
}

export interface IntegrationExportAdminCommand {
  exportId: bigint;
  outcome: { activityId: string } | { absent: true };
  athleteId?: string;
  apply: boolean;
}

function positiveId(candidate: string | undefined, flag: string): string {
  if (!candidate || !/^[1-9]\d{0,18}$/.test(candidate) || BigInt(candidate) > 9223372036854775807n) {
    throw new IntegrationExportAdminError(`${flag} requires one positive integer ID.`);
  }
  return candidate;
}

export function parseIntegrationExportAdminArguments(argv: readonly string[]): IntegrationExportAdminCommand {
  const flags = new Map<string, string | true>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!['--export-id', '--activity-id', '--athlete-id', '--absent', '--apply'].includes(flag)) {
      throw new IntegrationExportAdminError(`Unknown argument ${flag}.`);
    }
    if (flags.has(flag)) {
      throw new IntegrationExportAdminError(`${flag} is given twice.`);
    }
    if (flag === '--absent' || flag === '--apply') {
      flags.set(flag, true);
    } else {
      const candidate = argv[index + 1];
      flags.set(flag, positiveId(candidate, flag));
      index += 1;
    }
  }
  const exportId = BigInt(positiveId(flags.get('--export-id') as string | undefined, '--export-id'));
  if (flags.has('--absent') === flags.has('--activity-id')) {
    throw new IntegrationExportAdminError('Choose exactly one of --activity-id or --absent.');
  }
  const athleteId = flags.get('--athlete-id') as string | undefined;
  const apply = flags.has('--apply');
  if (apply && !athleteId) {
    throw new IntegrationExportAdminError('--apply requires the verified --athlete-id.');
  }
  return {
    exportId,
    outcome: flags.has('--absent') ? { absent: true } : { activityId: flags.get('--activity-id') as string },
    athleteId,
    apply,
  };
}

/** Lock order matches workers and disconnect: ledger, queue, credential, export. */
export async function reconcileIntegrationExport(
  database: Pick<Database, 'transaction'>,
  command: IntegrationExportAdminCommand,
) {
  if (command.apply && !command.athleteId) {
    throw new IntegrationExportAdminError('--apply requires the verified --athlete-id.');
  }
  return database.transaction(
    async (transaction) => {
      await transaction.execute(sql`select set_config('lock_timeout', '5s', true),
      set_config('statement_timeout', '30s', true)`);
      const [observed] = await transaction
        .select()
        .from(integrationExports)
        .where(eq(integrationExports.id, command.exportId));
      if (!observed?.jobRunId || observed.status !== 'uncertain') {
        throw new IntegrationExportAdminError('Only an UNCERTAIN export with a recorded worker run can be reconciled.');
      }
      const [run] = await transaction
        .select()
        .from(backgroundJobRuns)
        .where(eq(backgroundJobRuns.id, observed.jobRunId))
        .for('update');
      if (!run || run.family !== 'integration-export' || !['succeeded', 'failed', 'cancelled'].includes(run.status)) {
        throw new IntegrationExportAdminError('The export worker run must be terminal before reconciliation.');
      }
      const attempt = await readBackgroundJobQueueAttempt(transaction, run.id, run.queue);
      if (attempt && !['completed', 'failed', 'cancelled'].includes(attempt.state)) {
        throw new IntegrationExportAdminError(
          'The queue attempt is still pending or in flight. Wait for it to finish.',
        );
      }
      if (!observed.credentialId) {
        throw new IntegrationExportAdminError('The export no longer has an authorized destination.');
      }
      const [credential] = await transaction
        .select()
        .from(integrationCredentials)
        .where(eq(integrationCredentials.id, observed.credentialId))
        .for('update');
      const [current] = await transaction
        .select()
        .from(integrationExports)
        .where(eq(integrationExports.id, command.exportId))
        .for('update');
      if (current?.status !== 'uncertain' || current.jobRunId !== run.id) {
        throw new IntegrationExportAdminError('The export changed during reconciliation. Run the dry run again.');
      }
      if (
        current.provider !== 'strava' ||
        !current.externalAccountId ||
        !current.connectionGeneration ||
        !current.snapshot
      ) {
        throw new IntegrationExportAdminError('The export has no verifiable Strava destination and snapshot.');
      }
      if (
        !credential ||
        credential.status !== 'active' ||
        credential.id !== current.credentialId ||
        credential.connectionGeneration !== current.connectionGeneration ||
        credential.externalAccountId !== current.externalAccountId
      ) {
        throw new IntegrationExportAdminError('The export destination is no longer the same active Strava connection.');
      }
      if (command.athleteId && command.athleteId !== current.externalAccountId) {
        throw new IntegrationExportAdminError(
          `The recorded Strava athlete is ${current.externalAccountId}; the supplied athlete does not match.`,
        );
      }
      const activityId =
        'activityId' in command.outcome ? positiveId(command.outcome.activityId, '--activity-id') : null;
      const nextStatus = activityId ? 'success' : 'error';
      if (command.apply) {
        await transaction
          .update(integrationExports)
          .set({
            status: nextStatus,
            externalActivityId: activityId,
            error: activityId ? null : 'An operator confirmed this activity is absent. You can retry exporting',
            updatedAt: new Date(),
            ...(activityId ? { syncedAt: new Date() } : { dispatchedAt: null }),
          })
          .where(and(eq(integrationExports.id, current.id), eq(integrationExports.jobRunId, run.id)));
      }
      return {
        applied: command.apply,
        exportId: current.id.toString(),
        sessionId: current.sessionId,
        stravaAthleteId: current.externalAccountId,
        workerRunId: run.id,
        workerStatus: run.status,
        queueStatus: attempt?.state ?? 'archived',
        before: 'UNCERTAIN',
        after: activityId ? 'SUCCEEDED' : 'FAILED',
        externalActivityId: activityId,
        activityName: current.snapshot.activity.name,
        activityStartedAt: current.snapshot.activity.startDateLocal,
        enqueued: false,
      };
    },
    { isolationLevel: 'read committed' },
  );
}

async function main(): Promise<void> {
  let command: IntegrationExportAdminCommand;
  try {
    command = parseIntegrationExportAdminArguments(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n${INTEGRATION_EXPORT_ADMIN_USAGE}\n`,
    );
    process.exitCode = 2;
    return;
  }
  try {
    const report = await reconcileIntegrationExport(db, command);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (!command.apply) {
      process.stdout.write('Dry run: nothing was written. Verify the athlete and outcome before applying.\n');
    }
  } catch (error) {
    const message =
      error instanceof IntegrationExportAdminError
        ? error.message
        : `${error instanceof Error ? error.name : 'Error'} (database code ${getPostgresErrorCode(error) ?? 'none'})`;
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
