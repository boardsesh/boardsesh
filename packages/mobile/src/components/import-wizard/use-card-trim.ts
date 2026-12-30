import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';
import { endingScan } from '../../lib/attempts/ending-scan-engine';
import { suggestedTrim } from '../../lib/attempts/ending-scan-readings';
import type { ReviewClip } from '../../lib/attempts/review';
import { setShownTrim } from '../../lib/attempts/shown-trims';
import { trimToFile } from '../../lib/attempts/trim-to-file';
import type { Archive } from '../../lib/attempts/use-archive';

type Shown = {
  hasSeveralTries: boolean;
  /** The card has a line for it. */
  hasLine: boolean;
};

/**
 * The cut that this video gets with its answer, and the way to keep all of it. Null when it stays whole. What this
 * answers has to be on screen: filing goes by it, and gives no video a cut that its card didn't show.
 */
export function useCardTrim(archive: Archive, clip: ReviewClip | undefined, { hasSeveralTries, hasLine }: Shown) {
  const id = clip?.id;
  const reading = useSyncExternalStore(
    endingScan.subscribe,
    useCallback(() => {
      const { archive: read, readings } = endingScan.state();
      return read === archive && id ? readings.get(id) : undefined;
    }, [archive, id]),
  );
  const offered = reading && suggestedTrim(reading);
  const trim = clip && offered && hasLine ? trimToFile(clip, reading, null, hasSeveralTries) : undefined;
  const startMs = trim?.startMs;
  const endMs = trim?.endMs;
  // Before the next tap can come in.
  useLayoutEffect(() => {
    if (id) {
      const isCut = startMs !== undefined && endMs !== undefined;
      setShownTrim(archive, id, isCut ? { startMs, endMs } : null);
    }
  }, [archive, id, startMs, endMs]);
  if (!trim || !offered || !id) {
    return null;
  }
  return {
    lengthMs: trim.endMs - trim.startMs,
    undo: () => endingScan.answerTrims(new Map([[id, offered]]), () => false),
  };
}
