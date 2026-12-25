import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReviewClip, ReviewPatch } from '../../lib/attempts/review';
import type { AttemptProject, Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { importForReview } from './attempt-import';
import type { ReviewIntent } from './open-review';

type Screen = 'play' | 'choose' | 'summary';
type Edit = Pick<ReviewClip, 'id' | 'project' | 'outcome'>;
const ready = (clip: ReviewClip) => !clip.missing && clip.project !== null && clip.outcome !== null;

export function useVideoReview(archive: Archive, mode: ReviewIntent['mode'], focused: boolean, onClose: () => void) {
  const { t } = useTranslation('video');
  const [clips, setClips] = useState<ReviewClip[]>([]);
  const [current, setCurrent] = useState<string>();
  const [manual, setManual] = useState<AttemptProject>();
  const [screen, setScreen] = useState<Screen>('play');
  const [last, setLast] = useState<Edit>();
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [progress, setProgress] = useState<string>();
  const [error, setError] = useState<string>();
  // Only keep descriptors for the three covers shown on the receipt. The files
  // belong to the archive and never move into UI state.
  const [receipt, setReceipt] = useState<{ count: number; covers: ReviewClip[] }>();
  const lock = useRef(false);
  const mounted = useRef(false);
  const started = useRef(false);
  const times = useRef(new Map<string, number>());
  const index = clips.findIndex((clip) => clip.id === current);
  const clip = clips[index];
  const complete = clips.filter(ready);
  const active = useCallback(() => mounted.current && archive.current(), [archive]);

  const run = useCallback(
    async (operation: () => Promise<void>, failure: string) => {
      if (lock.current || !active()) {
        return;
      }
      lock.current = true;
      setBusy(true);
      setError(undefined);
      setReceipt(undefined);
      try {
        await operation();
      } catch {
        if (active()) {
          setError(failure);
        }
      } finally {
        lock.current = false;
        if (active()) {
          setProgress(undefined);
          setBusy(false);
        }
      }
    },
    [active],
  );

  const pick = useCallback(
    async (opening = false) => {
      const { imported, total } = await importForReview(
        archive,
        (position, count) => {
          setProgress(t('bulk.importing', { index: position, total: count }));
        },
        active,
      );
      if (!active()) {
        return;
      }
      const all = await archive.reviewClips();
      if (!active()) {
        return;
      }
      // Backing out of the picker returns to where it was opened, not to last week's videos.
      if (!total && (opening || !all.length)) {
        setCancelled(true);
        return;
      }
      if (imported.size < total) {
        setError(t('attempts.importPartial', { saved: imported.size, total }));
      }
      setClips(all);
      const first = all.find((item) => imported.has(item.id));
      if (first) {
        setCurrent(first.id);
        setScreen('play');
        setLast(undefined);
      } else {
        // Nothing new could be read. Stay on what was open, or show what was already waiting.
        setCurrent((open) => open ?? all[0]?.id);
      }
    },
    [active, archive, t],
  );

  useEffect(() => {
    // A shared video can supersede the native picker. Never pop its route.
    if (focused && cancelled) {
      onClose();
    }
  }, [focused, cancelled, onClose]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!focused || started.current) {
      return;
    }
    started.current = true;
    void run(async () => {
      if (mode === 'add') {
        return pick(true);
      }
      const all = await archive.reviewClips();
      if (!active()) {
        return;
      }
      if (!all.length) {
        return pick(true);
      }
      setClips(all);
      const first = all.find((item) => !ready(item));
      setCurrent((first ?? all[0]).id);
      if (!first) {
        setScreen('summary');
      }
    }, t('attempts.importFailed'));
  }, [archive, active, focused, mode, pick, run, t]);

  const watch = useCallback((id: string) => {
    if (lock.current) {
      return;
    }
    setError(undefined);
    setReceipt(undefined);
    setCurrent(id);
    setScreen('play');
  }, []);
  const next = () => {
    const following = clips.slice(index + 1).find((item) => !ready(item));
    if (following) {
      setCurrent(following.id);
    } else {
      setScreen('summary');
    }
  };
  const edit = (patch: ReviewPatch) => {
    if (!clip) {
      return;
    }
    void run(async () => {
      await archive.updateReview([clip.id], patch);
      if (!active()) {
        return;
      }
      const updated = { ...clip, ...patch };
      setClips(clips.map((item) => (item.id === clip.id ? updated : item)));
      setLast(clip);
      setManual(undefined);
      setScreen('play');
      if (ready(updated)) {
        next();
      } else if (!updated.project) {
        setScreen('choose');
      }
    }, t('attempts.changeFailed'));
  };
  const undo = () => {
    if (!last) {
      return;
    }
    void run(async () => {
      await archive.updateReview([last.id], { project: last.project, outcome: last.outcome });
      if (!active()) {
        return;
      }
      setClips(clips.map((item) => (item.id === last.id ? { ...item, ...last } : item)));
      setCurrent(last.id);
      setScreen('play');
      setLast(undefined);
    }, t('attempts.changeFailed'));
  };
  const remove = () =>
    void run(async () => {
      await archive.discardReview(clip.id);
      if (!active()) {
        return;
      }
      const remaining = clips.filter((item) => item.id !== clip.id);
      times.current.delete(clip.id);
      setClips(remaining);
      setLast(undefined);
      if (!remaining.length) {
        return onClose();
      }
      setCurrent((remaining[index] ?? remaining[0]).id);
    }, t('attempts.changeFailed'));

  const finish = () =>
    void run(async () => {
      if (!complete.length) {
        return;
      }
      try {
        await archive.finishReview(complete.map((item) => item.id));
      } catch {
        // The transaction rolled back. Recheck file availability before another save.
        const refreshed = await archive.reviewClips();
        if (active()) {
          setClips(refreshed);
        }
        throw new Error('Review not saved');
      }
      if (!active()) {
        return;
      }
      complete.forEach((item) => times.current.delete(item.id));
      const remaining = clips.filter((item) => !ready(item));
      setClips(remaining);
      setCurrent(remaining[0]?.id);
      setReceipt({ count: complete.length, covers: complete.slice(0, 3) });
      setLast(undefined);
      setScreen('summary');
    }, t('attempts.changeFailed'));

  return {
    clips,
    index,
    clip,
    screen,
    busy,
    error,
    progress,
    saved: receipt?.count ?? 0,
    covers: receipt?.covers,
    watch,
    finish,
    remove,
    undo,
    manual,
    setManual,
    canUndo: !!last,
    count: complete.length,
    initialTime: clip ? (times.current.get(clip.id) ?? 0) : 0,
    remember: (seconds: number) => times.current.set(clip.id, seconds),
    add: () => void run(() => pick(), t('attempts.importFailed')),
    mark: (outcome: Attempt['outcome'], suggestion?: AttemptProject) =>
      edit({ outcome, project: clip.project ?? suggestion ?? null }),
    choose: (project: AttemptProject) => edit({ project }),
    navigate: (to: Screen) => {
      if (!lock.current) {
        setScreen(to);
      }
    },
    skip: () => {
      if (!lock.current) {
        next();
      }
    },
    back: () => {
      if (lock.current) {
        return;
      }
      if (manual) {
        setManual(undefined);
        return;
      }
      if (screen === 'choose') {
        setScreen('play');
      } else {
        onClose();
      }
    },
  };
}

export type VideoReview = ReturnType<typeof useVideoReview>;
