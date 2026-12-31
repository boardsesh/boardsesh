import type { Archive } from '../archive';
import { RunJournal } from '../import-pipeline/journal';
import { runParts } from '../import-pipeline/run-parts';
import { idsToSort } from './run-items';

/**
 * The videos of the last import of this sign-in and what was cut out of them, from the journal: for its last page after
 * a restart, when an import that was done has no run. Also those that the climber answered, which `import_filings`
 * leaves out of `filedForYou`.
 */
export async function lastImportIds(archive: Archive): Promise<string[]> {
  const stored = await new RunJournal(archive).read();
  return stored ? [...idsToSort(stored), ...(await runParts(archive, stored.id))] : [];
}
