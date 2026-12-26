import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { importJob, isImporting } from '../../lib/attempts/import-job';
import type { ReviewClip } from '../../lib/attempts/review';
import { acceptedReadings, groupReadings, readClips, type ReadClip } from '../../lib/attempts/review-groups';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import { useReviewMatches } from '../../lib/attempts/use-review-matches';
import { hapticSelection, hapticSuccess } from '../../lib/haptics';
import type { ReviewIntent } from './open-review';
import { useReviewClips } from './use-review-clips';

type Watching = {
  screen: 'play';
  id: string;
  /** The only video opens by itself, so leaving it leaves the review. */
  isAlone?: boolean;
};
type Place =
  | { screen: 'list' }
  | Watching
  | { screen: 'choose'; ids: readonly string[]; from: { screen: 'list' } | Watching }
  // Only descriptors for the covers. The files belong to the archive.
  | { screen: 'saved'; count: number; covers: readonly ReviewClip[] };
type Edit = Pick<ReviewClip, 'id' | 'project' | 'outcome'>;
const list = { screen: 'list' } as const;
const choice = { screen: 'choose' } as const;

export function useVideoReview({ archive, mode, session }: ReviewIntent, focused: boolean, onClose: () => void) {
  const { t } = useTranslation('video');
  const inbox = useReviewClips(archive, mode, focused, onClose);
  const { clips, setClips, loaded, before, job, run, active, isLocked, clearError } = inbox;
  const { matches, outcomes, logs, loading, recent } = useReviewMatches(archive, clips, session);
  const readings = useMemo(() => readClips(clips, matches, outcomes), [clips, matches, outcomes]);
  const groups = useMemo(
    () => groupReadings(readings, matches, (tickUuid) => logs.get(tickUuid)?.at),
    [readings, matches, logs],
  );
  /** As the list shows them, so the player and its strip go the same way. */
  const ordered = useMemo(() => groups.flatMap((group) => group.clips), [groups]);
  const [asked, setPlace] = useState<Place>(list);
  const [manual, setManual] = useState<AttemptProject>();
  const [last, setLast] = useState<Edit>();
  const times = useRef(new Map<string, number>());
  const skipped = useRef(new Set<string>());
  const settled = useRef(false);

  const isGone =
    (asked.screen === 'play' && !ordered.some(({ clip }) => clip.id === asked.id)) ||
    (asked.screen === 'choose' && !ordered.some(({ clip }) => asked.ids.includes(clip.id)));
  const place = isGone ? list : asked;
  const index = place.screen === 'play' ? ordered.findIndex(({ clip }) => clip.id === place.id) : -1;
  const reading: ReadClip | undefined = ordered[index];
  const chosen = place.screen === 'choose' ? ordered.filter(({ clip }) => place.ids.includes(clip.id)) : [];
  const count = readings.filter(({ isReady }) => isReady).length;

  // A list of one is a detour, so a single video opens at once. Never more than once, and never
  // while more are coming.
  const only = clips.length === 1 ? clips[0] : undefined;
  useEffect(() => {
    if (settled.current || !loaded || !clips.length || isImporting(job)) {
      return;
    }
    if (only && before.has(only.id) && !job) {
      return;
    }
    settled.current = true;
    if (only && !only.missing && !job) {
      setPlace({ screen: 'play', id: only.id, isAlone: true });
    }
  }, [before, clips.length, job, loaded, only]);

  const go = useCallback(
    (to: Place) => {
      if (isLocked()) {
        return;
      }
      settled.current = true;
      clearError();
      setManual(undefined);
      setPlace(to);
    },
    [clearError, isLocked],
  );
  const watch = useCallback((id: string) => go({ screen: 'play', id }), [go]);
  const showList = useCallback(() => go(list), [go]);
  /** The next video that needs an answer. They land in any order, so it can also sit before this one. */
  const following = (id: string): Place => {
    const here = ordered.findIndex(({ clip }) => clip.id === id);
    const earlier = ordered.slice(0, here).filter(({ clip }) => !skipped.current.has(clip.id));
    const next = [...ordered.slice(here + 1), ...earlier].find(({ clip, isReady }) => !isReady && !clip.missing);
    return next ? { screen: 'play', id: next.clip.id } : list;
  };

  const edit = async (ids: readonly string[], patch: Partial<Edit>) => {
    await archive.updateReview(ids, patch);
    if (!active()) {
      return false;
    }
    setClips((all) => all.map((clip) => (ids.includes(clip.id) ? { ...clip, ...patch } : clip)));
    return true;
  };
  const failed = t('attempts.changeFailed');

  const mark = (outcome: Attempt['outcome']) => {
    if (!reading) {
      return;
    }
    const { clip, project } = reading;
    void run(async () => {
      // The climb on screen is part of the answer, also when it was only suggested.
      if (await edit([clip.id], { outcome, project })) {
        setLast(clip);
        setPlace(project || place.screen !== 'play' ? following(clip.id) : { ...choice, ids: [clip.id], from: place });
      }
    }, failed);
  };
  const flip = useCallback(
    ({ clip, project, outcome }: ReadClip) => {
      if (clip.missing) {
        return;
      }
      const next = { project, outcome: outcome === 'try' ? ('send' as const) : ('try' as const) };
      hapticSelection();
      void run(async () => {
        await archive.updateReview([clip.id], next);
        if (active()) {
          setClips((all) => all.map((item) => (item.id === clip.id ? { ...item, ...next } : item)));
          setLast(undefined);
        }
      }, failed);
    },
    [active, archive, failed, run, setClips],
  );
  const choose = (project: AttemptProject) => {
    if (place.screen !== 'choose') {
      return;
    }
    const { ids, from } = place;
    void run(async () => {
      if (!(await edit(ids, { project }))) {
        return;
      }
      setManual(undefined);
      setLast(undefined);
      const isAnswered = chosen.every(({ clip }) => clip.outcome !== null);
      setPlace(from.screen === 'play' && isAnswered ? following(from.id) : from);
    }, failed);
  };
  const undo = () => {
    if (!last) {
      return;
    }
    const { id, project, outcome } = last;
    void run(async () => {
      if (await edit([id], { project, outcome })) {
        setPlace({ screen: 'play', id });
        setLast(undefined);
      }
    }, failed);
  };
  const remove = () => {
    if (!reading) {
      return;
    }
    const { id } = reading.clip;
    const then = ordered[index + 1] ?? ordered[index - 1];
    void run(async () => {
      await archive.discardReview(id);
      times.current.delete(id);
      // Read again: more can have landed since the question was asked.
      const remaining = await inbox.load();
      if (!remaining) {
        return;
      }
      setLast(undefined);
      if (!remaining.length && !isImporting(importJob())) {
        return onClose();
      }
      setPlace(then ? { screen: 'play', id: then.clip.id } : list);
    }, failed);
  };
  const finish = () => {
    const accepted = acceptedReadings(readings);
    if (!accepted.size) {
      return;
    }
    void run(async () => {
      try {
        await archive.finishReview([...accepted.keys()], accepted);
      } catch {
        // The transaction rolled back. Recheck file availability before another save.
        await inbox.load();
        throw new Error('Review not saved');
      }
      if (!active()) {
        return;
      }
      const filed = clips.filter(({ id }) => accepted.has(id));
      filed.forEach(({ id }) => times.current.delete(id));
      setClips((all) => all.filter(({ id }) => !accepted.has(id)));
      setLast(undefined);
      setPlace({ screen: 'saved', count: filed.length, covers: filed.slice(0, 3) });
      hapticSuccess();
    }, failed);
  };

  return {
    clips,
    groups,
    ordered,
    matches,
    recent,
    /** The logbook is still being read, so the suggestions are not complete. */
    loading,
    loaded,
    place,
    index,
    reading,
    chosen,
    count,
    job,
    busy: inbox.busy,
    error: inbox.error,
    canAdd: inbox.canAdd,
    add: inbox.add,
    stop: () => inbox.stop(place.screen !== 'saved'),
    manual,
    setManual,
    canUndo: !!last,
    undo,
    watch,
    showList,
    flip,
    mark,
    choose,
    remove,
    finish,
    skip: () => {
      if (reading) {
        skipped.current.add(reading.clip.id);
        go(following(reading.clip.id));
      }
    },
    chooseFor: useCallback(
      (ids: readonly string[]) => go({ ...choice, ids, from: place.screen === 'play' ? place : list }),
      [go, place],
    ),
    initialTime: reading ? (times.current.get(reading.clip.id) ?? 0) : 0,
    remember: (seconds: number) => {
      if (reading) {
        times.current.set(reading.clip.id, seconds);
      }
    },
    back: () => {
      if (isLocked()) {
        return;
      }
      if (manual) {
        setManual(undefined);
      } else if (place.screen === 'choose') {
        go(place.from);
      } else if (place.screen === 'play' && !place.isAlone) {
        go(list);
      } else {
        onClose();
      }
    },
  };
}

export type VideoReview = ReturnType<typeof useVideoReview>;
