import { parseArgs } from 'node:util';
import { rebuildOpinionStats } from '../src/queries/climb-stats/opinion-rebuild';
import { createScriptDb } from './db-connection';

async function main() {
  const { values } = parseArgs({ options: { apply: { type: 'boolean' } } });
  const { db, close } = createScriptDb();
  try {
    const report = await rebuildOpinionStats(db, values.apply);
    console.log(values.apply ? 'Applied batches' : 'Preview, batches rolled back');
    console.table(report);
  } finally {
    await close();
  }
}
void main().catch((error) => {
  // Database errors can include query parameters. Keep the report aggregate-only.
  console.error(
    error instanceof Error && !error.cause ? error.message : 'Rebuild stopped. Check the database job logs and retry.',
  );
  process.exitCode = 1;
});
