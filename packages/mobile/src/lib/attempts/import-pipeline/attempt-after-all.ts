import type { Archive } from '../archive';
import { storedClip } from '../catalog';
import { readFiledBy, weakest } from '../filed-by';

type FilingRow = { run: string; climb: string; label: string };

/**
 * A send that was filed for them and wasn't one. What the import wrote down about it follows, as if they had answered
 * Attempt in the wizard, so taking back what was filed treats the two the same.
 *
 * The answer is the way back: it is a send again that nobody looked at. `false` when the video changed since.
 */
export async function callAttempt(archive: Archive, id: string): Promise<() => Promise<boolean>> {
  const { catalog } = archive;
  const { db } = catalog;
  const payloadOf = async () => (await catalog.find(id))?.payload;
  /** What was filed is only written down anew when it still was what is saved. */
  const follow = async (filings: readonly FilingRow[], payload: string, labelOf: (filing: FilingRow) => string) => {
    for (const filing of filings) {
      const label = labelOf(filing);
      const by = readFiledBy({ climb: filing.climb, label });
      // With their climb and their word on the result nothing of it would be filed for them, and Done would not have it.
      const listedAs = filing.climb === 'user' ? filing.label : label;
      await db.runAsync('UPDATE import_filings SET label=?,payload=? WHERE run=? AND id=?', [
        listedAs,
        payload,
        filing.run,
        id,
      ]);
      if (by) {
        await db.runAsync('UPDATE import_run_videos SET provenance=? WHERE run=? AND clip=?', [
          weakest(by),
          filing.run,
          id,
        ]);
      }
    }
  };
  let undo = async () => false;
  await archive.change([id], async () => {
    const before = await catalog.find(id);
    if (!before) {
      throw new Error('Missing clip');
    }
    const filings = await db.getAllAsync<FilingRow>(
      'SELECT run,climb,label FROM import_filings WHERE id=? AND payload=? AND undoneAt IS NULL',
      [id, before.payload],
    );
    await archive.edit(id, { outcome: 'try' });
    const after = await payloadOf();
    if (after === undefined) {
      throw new Error('Missing clip');
    }
    await follow(filings, after, () => 'user');
    undo = async () => {
      let isBack = false;
      await archive.change([id], async () => {
        const now = await catalog.find(id);
        if (!now || now.payload !== after) {
          return;
        }
        await catalog.change(id, storedClip(before), Math.max(Date.now(), now.revision + 1));
        if (before.checkFinishBeforePost) {
          await db.runAsync('INSERT OR IGNORE INTO post_finish_checks(id) VALUES (?)', [id]);
        }
        await follow(filings, (await payloadOf()) ?? before.payload, ({ label }) => label);
        isBack = true;
      });
      return isBack;
    };
  });
  return undo;
}
