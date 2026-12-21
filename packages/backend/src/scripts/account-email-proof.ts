import { createDedicatedPoolFromUrl, createDbOnPool } from '@boardsesh/db/client';
import { importAccountEmailProofs } from '../auth/account-email/history';

async function main() {
  const [mode, flag, host, ...extra] = process.argv.slice(2);
  const connection = process.env.DATABASE_URL;
  if (
    !connection ||
    (mode !== 'plan' && mode !== 'apply') ||
    flag !== '--confirm-host' ||
    !host ||
    new URL(connection).hostname !== host ||
    extra.length ||
    process.env.DEBUG_SQL === 'true'
  ) {
    throw new Error('Invalid import configuration');
  }
  const pool = createDedicatedPoolFromUrl(connection, 1);
  try {
    const database = createDbOnPool(pool, { logger: false });
    const counts = await importAccountEmailProofs(database, mode === 'apply');
    process.stdout.write(JSON.stringify({ mode, ...counts }) + '\n');
  } finally {
    await pool.end({ timeout: 5 });
  }
}

void main().catch(() => {
  process.stderr.write('Email proof import failed. Check the command, database target and migration.\n');
  process.exitCode = 1;
});
