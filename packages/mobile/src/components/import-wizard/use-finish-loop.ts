import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { canCheckEndings, endingScan } from '../../lib/attempts/ending-scan-engine';
import type { Reading } from '../../lib/attempts/ending-scan-readings';
import type { ReviewClip } from '../../lib/attempts/review';
import { storedReadings } from '../../lib/attempts/stored-endings';
import type { Archive } from '../../lib/attempts/use-archive';
import { FROM_THE_START, type Opening } from '../video-compare/compare-deck';

type Loop = readonly [number, number];
/** The library answers after whatever it is busy with, which can be a whole import. The video doesn't wait for that. */
export const lookupPatienceMs = 250;

/** The seconds around the finish that the check chose. Null when it saw none, or read another version of the video. */
function loopOf(clip: ReviewClip, reading: Reading | undefined): Loop | null {
  const loop = reading?.hint?.loop;
  const isSameVideo = reading?.sourceRevision === clip.sourceRevision && reading?.listedMs === clip.durationMs;
  if (!loop || !isSameVideo) {
    return null;
  }
  const [from, until] = loop;
  return from >= 0 && from < until && from < (reading.playbackMs ?? clip.durationMs) / 1000 ? loop : null;
}
const openingFor = (loop: Loop | null): Opening => (loop ? { at: loop[0], rate: 1, loop } : FROM_THE_START);

function readingOf(archive: Archive, id: string) {
  const { archive: read, readings } = endingScan.state();
  return read === archive ? readings.get(id) : undefined;
}

/**
 * The finish of this video as its check found it, and where the video opens. `opening` is null for a moment, while the
 * library is asked about a video of an earlier import. It is chosen once: a reading that comes in later only gives
 * them the loop to go to, and leaves the video where it is.
 */
export function useFinishLoop(archive: Archive, clip: ReviewClip, isAsked: boolean) {
  const { id, sourceRevision } = clip;
  const current = useSyncExternalStore(
    endingScan.subscribe,
    useCallback(() => readingOf(archive, id), [archive, id]),
  );
  const [stored, setStored] = useState<Reading>();
  const [needsLookup] = useState(() => isAsked && !current && canCheckEndings());
  const loop = isAsked ? loopOf(clip, current ?? stored) : null;
  const [opening, setOpening] = useState<Opening | null>(() => (needsLookup ? null : openingFor(loop)));
  const latest = useRef(clip);
  latest.current = clip;
  useEffect(() => {
    if (!needsLookup) {
      return undefined;
    }
    let isHere = true;
    const open = (found?: Reading) =>
      setOpening((known) => known ?? openingFor(loopOf(latest.current, readingOf(archive, id) ?? found)));
    const timer = setTimeout(open, lookupPatienceMs);
    void storedReadings(archive, [latest.current]).then((readings) => {
      if (isHere) {
        clearTimeout(timer);
        setStored(readings.get(id));
        open(readings.get(id));
      }
    });
    return () => {
      isHere = false;
      clearTimeout(timer);
    };
  }, [needsLookup, archive, id, sourceRevision]);
  return { loop, opening };
}
