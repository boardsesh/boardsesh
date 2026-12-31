import type { Archive } from '../archive';
import type { CatalogDb } from '../catalog';

/**
 * A new part of a video that an import brought in, or of a part of that one. In the transaction that stages the part:
 * its row in review doesn't say what it was cut out of, so nobody could tell later. The run files none of these.
 */
export async function notePart(db: CatalogDb, originalId: string, partId: string) {
  await db.runAsync(
    `INSERT OR IGNORE INTO import_run_parts(run,id)
     SELECT videos.run,? FROM import_run_videos AS videos JOIN import_runs AS runs ON runs.id=videos.run
       WHERE videos.clip=? AND (videos.state='landed' OR (videos.state='repeat' AND runs.preset IS NOT NULL))
     UNION SELECT run,? FROM import_run_parts WHERE id=?`,
    [partId, originalId, partId, originalId],
  );
}

/** What was cut out of the videos of a run, in that order. Some can be deleted since. */
export async function runParts(archive: Archive, runId: string): Promise<string[]> {
  const rows = await archive.run(() =>
    archive.catalog.db.getAllAsync<{ id: string }>('SELECT id FROM import_run_parts WHERE run=? ORDER BY rowid', [
      runId,
    ]),
  );
  return rows.map(({ id }) => id);
}
