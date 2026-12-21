import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { climbOpinionWritesEnabled, protectGradeBaseline, RolloutError } from '../src/queries/climb-opinion-rollout';
import { backfillClimbOpinions } from '../src/queries/climb-opinions/backfill';
import { createScriptDb, getScriptDatabaseUrl } from './db-connection';

const { values } = parseArgs({
  options: {
    apply: { type: 'boolean' },
    prepare: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    resume: { type: 'boolean' },
    'pause-ms': { type: 'string', default: '100' },
    'batch-size': { type: 'string', default: '25' },
  },
});

function invalid(message: string): never {
  console.error(message);
  process.exit(1);
}

const apply = values.apply === true;
if ([apply, values.prepare, values['dry-run']].filter(Boolean).length > 1 || (values.resume && !apply)) {
  invalid('Choose --dry-run (default), --prepare, or --apply [--resume].');
}
const batchSize = Number(values['batch-size']);
if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) {
  invalid('Choose a --batch-size from 1 to 100 accounts.');
}
if (apply && !climbOpinionWritesEnabled()) {
  invalid('Deploy and enable BOARDSESH_CLIMB_OPINIONS=write on all writers and this command first.');
}

const directory = new URL('../../../.boardsesh/', import.meta.url);

// Keep the account cursor private. Only the totals go to logs. A crash before
// the atomic rename replays the last committed batch, which is idempotent.
function checkpointFor(databaseUrl: string) {
  const { host, pathname } = new URL(databaseUrl);
  const target = createHash('sha256')
    .update(host + pathname)
    .digest('hex')
    .slice(0, 16);
  const cursor = new URL(`climb-opinions-${target}.json`, directory);
  return {
    read(): string | undefined {
      const last: unknown = JSON.parse(readFileSync(cursor, 'utf8'));
      if (last === null) {
        return undefined;
      }
      if (typeof last !== 'string' || !last) {
        throw new Error('Invalid checkpoint');
      }
      return last;
    },
    save(last: string | null) {
      mkdirSync(directory, { recursive: true });
      const temporary = new URL(`climb-opinions-${randomUUID()}.tmp`, directory);
      writeFileSync(temporary, JSON.stringify(last), { mode: 0o600, flag: 'wx' });
      renameSync(temporary, cursor);
    },
  };
}

async function main() {
  const databaseUrl = getScriptDatabaseUrl();
  const { db, close } = createScriptDb(databaseUrl);
  try {
    if (values.prepare) {
      // Immediately before enabling dual writes, pin the history cutoff and
      // freeze the previous grade model. Repeated calls never move the cutoff.
      await protectGradeBaseline(db);
      console.log('Grade baseline protected. Enable opinion writes before applying history.');
      return;
    }
    const cursor = checkpointFor(databaseUrl);
    if (apply && !values.resume) {
      cursor.save(null);
    }
    const counts = await backfillClimbOpinions(db, {
      apply,
      batchSize,
      pauseMs: Number(values['pause-ms']),
      afterUserId: values.resume ? cursor.read() : undefined,
      checkpoint(last, progress) {
        cursor.save(last);
        if (progress.accounts % (batchSize * 10) === 0) {
          console.log('Committed', progress);
        }
      },
    });
    console.log(apply ? 'Applied' : 'Dry run', counts);
  } finally {
    await close();
  }
}

void main().catch((error: unknown) => {
  if (error instanceof RolloutError) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  // Drizzle errors can embed SQL and all bound account IDs.
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  const code = cause && typeof cause === 'object' && 'code' in cause ? String(cause.code) : '';
  console.error('Opinion migration stopped.', /^[A-Z0-9_]{2,24}$/.test(code) ? code : '');
  if (values.resume) {
    console.error('Verify this database’s private checkpoint, or restart without --resume.');
  }
  process.exitCode = 1;
});
