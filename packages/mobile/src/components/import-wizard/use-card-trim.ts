import { useCallback, useSyncExternalStore } from 'react';
import { endingScan } from '../../lib/attempts/ending-scan-engine';
import { suggestedTrim } from '../../lib/attempts/ending-scan-readings';
import type { ReviewClip } from '../../lib/attempts/review';
import { trimToFile } from '../../lib/attempts/trim-to-file';
import type { Archive } from '../../lib/attempts/use-archive';

/** The cut that this video gets with its answer, and the way to keep all of it. Null when it stays whole. */
export function useCardTrim(archive: Archive, clip: ReviewClip | undefined, hasSeveralTries: boolean) {
  const id = clip?.id;
  const reading = useSyncExternalStore(
    endingScan.subscribe,
    useCallback(() => {
      const { archive: read, readings } = endingScan.state();
      return read === archive && id ? readings.get(id) : undefined;
    }, [archive, id]),
  );
  const trim = clip && trimToFile(clip, reading, null, hasSeveralTries);
  const offered = reading && suggestedTrim(reading);
  if (!trim || !offered || !id) {
    return null;
  }
  return {
    lengthMs: trim.endMs - trim.startMs,
    undo: () => endingScan.answerTrims(new Map([[id, offered]]), () => false),
  };
}
