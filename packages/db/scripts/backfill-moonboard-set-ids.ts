/**
 * Backfill required_set_ids on MoonBoard board_climbs.
 *
 * MoonBoard climbs are imported with NULL required_set_ids. This derives the set
 * each climb needs from the grid cells its holds occupy (the cell -> set map in
 * @boardsesh/board-config) so the search set filter can exclude climbs that use
 * holds the user doesn't own (e.g. wooden holds). Idempotent — safe to re-run,
 * and intended to run after a fresh MoonBoard catalog import. The work itself is
 * in src/moonboard-catalog/set-id-backfill.ts, shared with the packaged library.
 *
 * Run from the full monorepo (board-config + the cell-set map must resolve):
 *   DB_URL=<target> vp run db:backfill-moonboard-set-ids [-- --batch-size 5000 --dry-run]
 */

import { getScriptDatabaseUrl, scriptDatabaseConnectionOptions } from './db-connection.js';
import { backfillMoonBoardRequiredSetIds } from '../src/moonboard-catalog/set-id-backfill.js';

const args = process.argv.slice(2);
const batchSize = args.includes('--batch-size') ? Number(args[args.indexOf('--batch-size') + 1]) : 5000;
const dryRun = args.includes('--dry-run');

async function main() {
  // Same connection createScriptDb() opens: one connection, TLS forced for remote hosts.
  const databaseUrl = getScriptDatabaseUrl();
  const { ssl } = scriptDatabaseConnectionOptions(databaseUrl) as { ssl?: 'require' | { rejectUnauthorized: true } };
  await backfillMoonBoardRequiredSetIds({ databaseUrl, ssl, batchSize, dryRun });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
