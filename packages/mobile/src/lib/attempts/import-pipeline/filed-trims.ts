import type { Archive } from '../archive';
import type { ReviewRecord } from '../put-back';
import { trimmedLength } from '../trim-to-file';
import { readClip } from '../types';
import { findFiled, type UndoRefusal, type UndoResult } from './filings';

/**
 * All of a video again that was filed with a cut. The file was never cut, so this only moves the start and the end back.
 * What was filed is written down anew, so the video can still be taken back as a whole, and when it is, nothing cuts it
 * again. It never rejects.
 */
export async function undoFiledTrim(
  archive: Archive,
  id: string,
  isPosting: (id: string) => boolean,
): Promise<UndoResult> {
  const { catalog } = archive;
  const { db } = catalog;
  let reason: UndoRefusal = 'failed';
  try {
    await archive.change([id], async () => {
      const { filed, before, refusal } = (await findFiled(archive, id, isPosting)) ?? {};
      if (!filed || !before) {
        reason = 'not-filed';
        throw new Error('Refused');
      }
      // Whether their storage has it makes no difference: the sync brings the edit there.
      if (refusal && refusal !== 'stored') {
        reason = refusal;
        throw new Error('Refused');
      }
      const { durationMs, startMs, endMs } = readClip(JSON.parse(filed.payload));
      if (trimmedLength({ durationMs, startMs, endMs }) === null) {
        return;
      }
      await archive.edit(id, { startMs: 0, endMs: durationMs, coverMs: 0 });
      const { payload } = (await catalog.find(id)) ?? {};
      const { ending } = before;
      const record: ReviewRecord = { ...before, ending: ending && { ...ending, isTrimUsed: 0 } };
      await db.runAsync('UPDATE import_filings SET payload=?,review=? WHERE run=? AND id=?', [
        payload ?? filed.payload,
        JSON.stringify(record),
        filed.run,
        id,
      ]);
    });
    return { isUndone: true };
  } catch {
    return { isUndone: false, reason };
  }
}
