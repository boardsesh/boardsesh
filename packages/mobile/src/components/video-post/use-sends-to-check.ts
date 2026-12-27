import { useCallback, useState } from 'react';
import type { Attempt } from '../../lib/attempts/types';
import type { LookReason } from '../../lib/video-post/needs-a-look';
import { sendSlot } from '../../lib/video-post/posted-sends';

/** One climb has one video, so of several the one filmed last goes up, as in Your videos. */
const newestOf = (clips: readonly Attempt[]): Attempt | undefined =>
  clips.reduce<Attempt | undefined>(
    (newest, clip) => (newest && newest.recordedAt >= clip.recordedAt ? newest : clip),
    undefined,
  );

/** The video of a climb that goes up: the one that has a yes, or else the newest. */
export function sendOf(slot: string | undefined, clips: readonly Attempt[], hasYes: (id: string) => boolean) {
  const those = clips.filter((clip) => sendSlot(clip) === slot);
  return those.find(({ id }) => hasYes(id)) ?? newestOf(those);
}

const NO_REASONS: readonly LookReason[] = [];

/**
 * Which of the ticked sends the climber has to see before they go up. Only the ones that were ticked are looked at:
 * a video that takes the place of another one here was never ticked, so that always has its page.
 */
export function useSendsToCheck(open: readonly Attempt[]) {
  const [ticked] = useState(() =>
    [...new Set(open.map(sendSlot))].flatMap((slot) => sendOf(slot, open, () => false) ?? []),
  );
  const [reasons, setReasons] = useState<ReadonlyMap<string, readonly LookReason[]>>(new Map());
  /** Fine as they are, and not opened by hand since. */
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
  const isOpen = new Set(open.map(({ id }) => id));
  return {
    /** The ones that nobody has an answer about yet. */
    checking: ticked.filter(({ id }) => isOpen.has(id) && !reasons.has(id)),
    isCleared: (id: string) => cleared.has(id),
    reasonsOf: (id: string) => reasons.get(id) ?? NO_REASONS,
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
