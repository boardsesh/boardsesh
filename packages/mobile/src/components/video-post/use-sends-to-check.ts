import { useCallback, useState } from 'react';
import { newestAttemptFirst, type Attempt } from '../../lib/attempts/types';
import { needsALook, type LookReason } from '../../lib/video-post/needs-a-look';
import { sendSlot } from '../../lib/video-post/posted-sends';

/** One climb has one video, so of several the one filmed last goes up, as in Your videos. */
const newestOf = (clips: readonly Attempt[]): Attempt | undefined => [...clips].sort(newestAttemptFirst).at(0);

/** The video of a climb that goes up: the one that has a yes, or else the newest. */
export function sendOf(slot: string | undefined, clips: readonly Attempt[], hasYes: (id: string) => boolean) {
  const those = clips.filter((clip) => sendSlot(clip) === slot);
  return those.find(({ id }) => hasYes(id)) ?? newestOf(those);
}

/**
 * Check the first choice for each climb. A replacement always opens its own page,
 * even when both videos were selected in the library.
 */
export function useSendsToCheck(open: readonly Attempt[], alternateIds?: ReadonlySet<string>) {
  const [ticked] = useState(() =>
    [...new Set(open.map(sendSlot))].flatMap((slot) => {
      const newest = sendOf(slot, open, () => false);
      // Even if the selected newest file disappeared before the archive opened,
      // its replacement must be seen and approved on its own page.
      return newest && !alternateIds?.has(newest.id) ? [newest] : [];
    }),
  );
  const [reasons, setReasons] = useState<ReadonlyMap<string, readonly LookReason[]>>(new Map());
  /** Fine as they are, and not opened by hand since. */
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
  const isOpen = new Set(open.map(({ id }) => id));
  return {
    /** The ones that nobody has an answer about yet. */
    checking: ticked.filter(({ id }) => isOpen.has(id) && !reasons.has(id)),
    isCleared: (id: string) => cleared.has(id),
    // An alternate take never went through SendCheck. Its page still needs the local reminders.
    reasonsOf: (clip: Attempt) => reasons.get(clip.id) ?? needsALook(clip),
    answer: useCallback((id: string, why: readonly LookReason[]) => {
      setReasons((before) => new Map(before).set(id, why));
      if (why.length === 0) {
        setCleared((before) => new Set([...before, id]));
      }
    }, []),
    /** It has a page from here on, whatever the check said. */
    show: useCallback(
      (id: string) =>
        setCleared((before) => (before.has(id) ? new Set([...before].filter((other) => other !== id)) : before)),
      [],
    ),
  };
}
