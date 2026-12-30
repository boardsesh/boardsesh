import type { Archive } from '../archive';
import type { CheckContext } from '../check-questions/types';
import { endingScan } from '../ending-scan-engine';
import type { ReviewSave } from '../review';
import { acceptedReadings, type ReadClip } from '../review-groups';
import { trimToFile, withTrim } from '../trim-to-file';

/**
 * What this screen files because of an answer. Only the videos that the card was about get a cut, because the card
 * shows it. Of any other one that the answer settled nobody saw a cut, so all of it goes in.
 */
export function acceptedHere(
  archive: Archive,
  sure: readonly ReadClip[],
  { turns }: Pick<CheckContext, 'turns'>,
  about: readonly string[],
): ReadonlyMap<string, ReviewSave> {
  const accepted = new Map(acceptedReadings(sure));
  const scan = endingScan.state();
  if (scan.archive !== archive) {
    return accepted;
  }
  for (const { clip } of sure) {
    const save = accepted.get(clip.id);
    if (save && about.includes(clip.id)) {
      const trim = trimToFile(clip, scan.readings.get(clip.id), null, !!turns?.get(clip.id)?.breaks.length);
      accepted.set(clip.id, withTrim(save, clip, trim));
    }
  }
  return accepted;
}
