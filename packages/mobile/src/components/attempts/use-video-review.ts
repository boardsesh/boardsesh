import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReviewClip, ReviewPatch } from '../../lib/attempts/review';
import type { AttemptProject, Attempt } from '../../lib/attempts/types';
import { importJob, isImporting, startImport, stopImport, useImportJob } from '../../lib/attempts/import-job';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { openIntake } from './open-intake';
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
  const [loaded, setLoaded] = useState(false);
  /** What was already here, from opening the picker until the first new video is in. */
  const [awaiting, setAwaiting] = useState<ReadonlySet<string>>();
  const [error, setError] = useState<string>();
  // Only keep descriptors for the three covers shown on the receipt. The files
  // belong to the archive and never move into UI state.
  const [receipt, setReceipt] = useState<{ count: number; covers: ReviewClip[] }>();
  const lock = useRef(false);
  const mounted = useRef(false);
  const started = useRef(false);
  const job = useImportJob(archive);
  const revision = useArchiveRevision();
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
          setBusy(false);
        }
      }
    },
    [active],
  );

  const load = useCallback(async () => {
    const all = await archive.reviewClips();
    if (!active()) {
      return null;
    }
    setClips(all);
    setLoaded(true);
    return all;
  }, [active, archive]);

  // Never inside the lock: the files can take minutes, and nobody should be held here for them.
  const bringIn = useCallback(
    async (opening: boolean) => {
      setError(undefined);
      try {
        const before = await load();
        if (!before) {
          return;
        }
        if (opening) {
          setAwaiting(new Set(before.map(({ id }) => id)));
        }
        const outcome = await startImport(archive, openIntake);
        if (!active()) {
          return;
        }
        if (outcome === 'started') {
          setReceipt(undefined);
        } else if (outcome === 'dismissed' && opening) {
          // Backing out of the picker returns to where it was opened, not to last week's videos.
          setCancelled(true);
        } else {
          setAwaiting(undefined);
        }
      } catch {
        if (active()) {
          setAwaiting(undefined);
          setLoaded(true);
          setError(t('attempts.importFailed'));
        }
      }
    },
    [active, archive, load, t],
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
    if (mode === 'add') {
      void bringIn(true);
      return;
    }
    void run(async () => {
      const all = await load();
      if (all && !all.length && !isImporting(importJob())) {
        void bringIn(true);
      }
    }, t('attempts.importFailed'));
  }, [bringIn, focused, load, mode, run, t]);

  // Videos land while others are being reviewed. The archive answers in order, so a reading
  // from before an edit never arrives after it.
  useEffect(() => {
    if (loaded) {
      void load().catch(() => {});
    }
  }, [load, loaded, revision]);
  // Opens a video only while none is open. One that lands later joins the list and moves nothing.
  const isWaiting = awaiting !== undefined && job?.phase !== 'done';
  useEffect(() => {
    if (clip || screen === 'summary' || cancelled || !clips.length) {
      return;
    }
    const fresh = awaiting && clips.find(({ id }) => !awaiting.has(id));
    if (!fresh && isWaiting) {
      return;
    }
    const first = fresh ?? clips.find((item) => !ready(item));
    setAwaiting(undefined);
    setCurrent((first ?? clips[0]).id);
    if (!first) {
      setScreen('summary');
    }
  }, [awaiting, cancelled, clip, clips, isWaiting, screen]);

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
      setClips((all) => all.map((item) => (item.id === clip.id ? updated : item)));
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
      const { id, project, outcome } = last;
      setClips((all) => all.map((item) => (item.id === id ? { ...item, project, outcome } : item)));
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
      setClips((all) => all.filter((item) => item.id !== clip.id));
      setLast(undefined);
      if (!remaining.length && !isImporting(importJob())) {
        return onClose();
      }
      setCurrent((remaining[index] ?? remaining[0])?.id);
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
      const filed = new Set(complete.map((item) => item.id));
      setClips((all) => all.filter((item) => !filed.has(item.id)));
      setCurrent(clips.find((item) => !filed.has(item.id))?.id);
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
    job,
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
    add: () => {
      if (!lock.current) {
        void bringIn(!clip && !receipt && screen !== 'summary');
      }
    },
    /** Keeps the videos that are in. */
    stop: () => {
      stopImport();
      setAwaiting(undefined);
      if (!clips.length && !receipt) {
        setCancelled(true);
      }
    },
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
