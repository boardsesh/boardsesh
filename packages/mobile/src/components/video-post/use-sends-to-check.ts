import { useCallback, useMemo, useState } from 'react';
import type { Attempt } from '../../lib/attempts/types';
import { needsALook } from '../../lib/video-post/needs-a-look';
import { sendsByClimb, sendSlot } from '../../lib/video-post/send-selection';
import { sameChoice } from '../../lib/video-post/batch-choice';
import type { CheckReason } from './SendCheck';

/** Only a session has no previous selection. A replacement always opens its own page. */
export function useSendsToCheck(open: readonly Attempt[], firstChoices?: ReadonlyMap<string, Attempt>) {
  const [ticked, setTicked] = useState(() =>
    [...sendsByClimb(open).values()].filter(
      (clip) => !firstChoices || sameChoice(firstChoices.get(sendSlot(clip)), clip),
    ),
  );
  const [reasons, setReasons] = useState<ReadonlyMap<string, readonly CheckReason[]>>(new Map());
  /** Fine as they are, and not opened by hand since. */
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
  const unchanged = useMemo(() => {
    const current = new Map(open.map((clip) => [clip.id, clip]));
    const matches = new Set<string>();
    for (const clip of ticked) {
      const now = current.get(clip.id);
      if (now && sameChoice(clip, now)) {
        matches.add(clip.id);
      }
    }
    return matches;
  }, [open, ticked]);
  // A check interrupted by a change must never restart behind an open editor.
  if (unchanged.size !== ticked.length) {
    setTicked(ticked.filter(({ id }) => unchanged.has(id)));
  }
  return {
    /** The ones that nobody has an answer about yet. */
    checking: ticked.filter(({ id }) => unchanged.has(id) && !reasons.has(id)),
    isCleared: (id: string) => unchanged.has(id) && cleared.has(id),
    // An alternate take never went through SendCheck. Its page still needs the local reminders.
    reasonsOf: (clip: Attempt) => (unchanged.has(clip.id) && reasons.get(clip.id)) || needsALook(clip),
    answer: useCallback((id: string, why: readonly CheckReason[]) => {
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
