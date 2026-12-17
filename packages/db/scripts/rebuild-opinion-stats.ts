import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { climbOpinionReadsEnabled } from '../src/queries/climb-opinion-rollout';
import { rebuildOpinionStats } from '../src/queries/climb-stats/opinion-rebuild';
import type { ClimbStatsKey } from '../src/queries/climb-stats/recompute';
import { createScriptDb, getScriptDatabaseUrl } from './db-connection';

const directory = new URL('../../../.boardsesh/', import.meta.url);

function checkpointFor(databaseUrl: string) {
  const { host, pathname } = new URL(databaseUrl);
  const target = createHash('sha256')
    .update(host + pathname)
    .digest('hex')
    .slice(0, 16);
  const cursor = new URL(`opinion-stats-${target}.json`, directory);
  const mode = climbOpinionReadsEnabled() ? 'read' : 'write';
  return {
    read(): ClimbStatsKey | undefined {
      const saved: unknown = JSON.parse(readFileSync(cursor, 'utf8'));
      if (!saved || typeof saved !== 'object' || !('mode' in saved) || saved.mode !== mode || !('after' in saved)) {
        throw new Error('Invalid stats checkpoint or mode. Restart without --resume.');
      }
      const { after } = saved;
      if (after === null) {
        return undefined;
      }
      if (
        !after ||
        typeof after !== 'object' ||
        !('boardType' in after) ||
        typeof after.boardType !== 'string' ||
        !('climbUuid' in after) ||
        typeof after.climbUuid !== 'string' ||
        !('angle' in after) ||
        typeof after.angle !== 'number' ||
        !Number.isSafeInteger(after.angle)
      ) {
        throw new Error('Invalid stats checkpoint. Restart without --resume.');
      }
      return { boardType: after.boardType, climbUuid: after.climbUuid, angle: after.angle };
    },
    save(after: ClimbStatsKey | null) {
      mkdirSync(directory, { recursive: true });
      const temporary = new URL(`opinion-stats-${randomUUID()}.tmp`, directory);
      writeFileSync(temporary, JSON.stringify({ mode, after }), { mode: 0o600, flag: 'wx' });
      renameSync(temporary, cursor);
    },
  };
}

async function main() {
  const { values } = parseArgs({ options: { apply: { type: 'boolean' }, resume: { type: 'boolean' } } });
  if (values.resume && !values.apply) {
    throw new Error('Use --resume only with --apply.');
  }
  const databaseUrl = getScriptDatabaseUrl();
  const cursor = checkpointFor(databaseUrl);
  const { db, close } = createScriptDb(databaseUrl);
  try {
    if (values.apply && !values.resume) {
      cursor.save(null);
    }
    const report = await rebuildOpinionStats(db, values.apply, {
      after: values.resume ? cursor.read() : undefined,
      checkpoint: (last) => cursor.save(last),
    });
    console.log(values.apply ? 'Applied batches' : 'Preview, batches rolled back');
    console.table(report);
  } finally {
    await close();
  }
}
void main().catch((error: unknown) => {
  // Database errors can include query parameters. Keep the report aggregate-only.
  console.error(
    error instanceof Error && !error.cause && !('code' in error)
      ? error.message
      : 'Rebuild stopped. Verify the target and retry with --apply --resume or restart without --resume.',
  );
  process.exitCode = 1;
});
