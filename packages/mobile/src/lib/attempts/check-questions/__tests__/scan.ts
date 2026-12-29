import { viewScan, type Reading } from '../../ending-scan-readings';
import type { Ending } from '../../review-groups';
import type { ReadScan } from '../types';

/** The check read these videos, and found this. */
export function scanOf(found: Record<string, Ending | undefined>): ReadScan {
  return (clips, outcomes) => {
    const readings = new Map(
      clips
        .filter(({ id }) => id in found)
        .map((clip): [string, Reading] => [
          clip.id,
          {
            sourceRevision: clip.sourceRevision,
            listedMs: clip.durationMs,
            state: 'checked',
            awaitingRead: false,
            bystander: false,
            hint: found[clip.id],
          },
        ]),
    );
    return viewScan({ clips, readings, outcomes, isRunning: false });
  };
}
