/** Research-only SQL runner. No application/primary URL fallback. */
import postgres from 'postgres';
import { readFile, writeFile } from 'node:fs/promises';

export async function withReplica(action) {
  const connection = process.env.BOARDSESH_READONLY_DATABASE_URL;
  if (!connection) {
    throw new Error('Load the documented readonly.env first');
  }
  const target = new URL(connection);
  if (
    target.searchParams.get('target_session_attrs') !== 'standby' ||
    target.username !== 'boardsesh_homelab_readonly'
  ) {
    throw new Error('Dedicated standby URL required');
  }
  const database = postgres(connection, { max: 1, connect_timeout: 10, onnotice: () => {} });
  try {
    return await database.begin('isolation level repeatable read read only', async (transaction) => {
      const [guard] = await transaction`SELECT current_user, pg_is_in_recovery() AS standby,
        current_setting('transaction_read_only') AS readonly, now() AS snapshot_at,
        pg_last_xact_replay_timestamp() AS replay_at`;
      if (!guard.standby || guard.readonly !== 'on' || guard.current_user !== 'boardsesh_homelab_readonly') {
        throw new Error('Replica read-only guard failed');
      }
      await transaction`SET LOCAL TIME ZONE 'UTC'`;
      await transaction`SET LOCAL statement_timeout = '60s'`;
      // Avoid parallel-query shared-memory pressure on the replica container.
      await transaction`SET LOCAL max_parallel_workers_per_gather = 0`;
      await transaction`SET LOCAL idle_in_transaction_session_timeout = '60s'`;
      return action(transaction, guard);
    });
  } finally {
    await database.end();
  }
}

if (process.argv[1]?.endsWith('/replica.mjs')) {
  const [queryPath, outputPath] = process.argv.slice(2);
  if (!queryPath || !outputPath) {
    throw new Error('Usage: replica.mjs query.sql output.json');
  }
  const query = await readFile(queryPath, 'utf8');
  const result = await withReplica(async (transaction, guard) => ({ guard, rows: await transaction.unsafe(query) }));
  await writeFile(outputPath, JSON.stringify(result, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ outputPath, rows: result.rows.length, guard: result.guard }));
}
