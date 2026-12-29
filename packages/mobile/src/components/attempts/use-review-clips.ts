import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoImportStarted } from '@boardsesh/analytics';
import { startImport, stopImport } from '../../lib/attempts/import-job';
import { hasFailed, isClaimed, isImportBusy, isImporting, useImportJob } from '../../lib/attempts/import-job-state';
import type { ReviewClip } from '../../lib/attempts/review';
import { useArchiveRevision } from '../../lib/attempts/use-archive';
import { trackVideoImport } from '../../lib/track-video-import';
import { hadNoPicker, hadNoRoom, openIntake } from './open-intake';
import type { ReviewIntent } from './open-review';
import { useImportGate } from './use-import-gate';
import { useLinkQuestions } from './use-link-questions';

const none: ReadonlySet<string> = new Set();

/** The videos waiting for a climb and a result, and the import that adds to them. */
export function useReviewClips(
  { archive, mode, surface, session, hidden }: ReviewIntent,
  focused: boolean,
  onClose: () => void,
) {
  const { t } = useTranslation('video');
  const [clips, setClips] = useState<ReviewClip[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [cancelled, setCancelled] = useState(false);
  const job = useImportJob(archive);
  /** From the tap on Import until the picker is done and its videos are in `clips`. */
  const [isOpening, setIsOpening] = useState(mode === 'add' && !isImporting(job));
  /** What was here before this visit opened the picker. */
  const [before, setBefore] = useState(none);
  const lock = useRef(false);
  /** From the tap on Import until the picker answered, so a second tap isn't counted. */
  const isAskingPicker = useRef(false);
  const mounted = useRef(false);
  const started = useRef(false);
  const revision = useArchiveRevision();
  const gate = useImportGate();
  const { pass } = gate;
  const ask = useLinkQuestions();
  const active = useCallback(() => mounted.current && archive.current(), [archive]);
  const isLocked = useCallback(() => lock.current, []);

  const run = useCallback(
    async (operation: () => Promise<void>, failure: string) => {
      if (lock.current || !active()) {
        return;
      }
      lock.current = true;
      setBusy(true);
      setError(undefined);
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
    const waiting = await archive.reviewClips();
    const all = hidden ? waiting.filter(({ id }) => !hidden.has(id)) : waiting;
    if (!active()) {
      return null;
    }
    setClips(all);
    setLoaded(true);
    return all;
  }, [active, archive, hidden]);

  /** Something was shown that could not be written: show what is there, and say so. */
  const recover = useCallback(
    async (failure: string) => {
      await load().catch(() => null);
      if (active()) {
        setError(failure);
      }
    },
    [active, load],
  );

  // Never inside the lock: the files can take minutes, and nobody should be held here for them.
  const bringIn = useCallback(
    async (opening: boolean) => {
      setError(undefined);
      if (opening) {
        setIsOpening(true);
      }
      try {
        const here = await load();
        if (!here) {
          return;
        }
        if (opening) {
          setBefore(new Set(here.map(({ id }) => id)));
        }
        const isFirstAsk = !isAskingPicker.current;
        if (isFirstAsk) {
          isAskingPicker.current = true;
          trackVideoImport(videoImportStarted(surface));
        }
        // Android can hold the picker back until an earlier one is done. By then the climber may be elsewhere.
        const way = await pass();
        const pick = async (wanted: () => boolean, onPicked: (count: number) => void) =>
          way && openIntake({ archive, way, ask, wanted, isHere: active, onPicked });
        const outcome = way ? await startImport(archive, pick, session?.id) : 'dismissed';
        if (outcome === 'dismissed' && opening && active()) {
          // Backing out of the picker returns to where it was opened, not to last week's videos.
          isAskingPicker.current = false;
          setCancelled(true);
          return;
        }
        // `false` is also the answer for an account that left, so only say so while one really is running.
        const isTaken = outcome === false && (isImportBusy() || isClaimed());
        // First the videos, so nothing in between says that there are none.
        await load().catch(() => null);
        if (isTaken && active()) {
          setError(t('bulk.arriving.busy'));
        }
      } catch (failure) {
        if (active()) {
          setLoaded(true);
          const words = hadNoPicker(failure) ? t('bulk.arriving.noPicker') : t('attempts.importFailed');
          setError((await hadNoRoom(failure)) ? t('linked.room') : words);
        }
      }
      isAskingPicker.current = false;
      if (active()) {
        setIsOpening(false);
      }
    },
    [active, archive, ask, load, pass, session, surface, t],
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
    // Videos that are still on their way come before choosing more. Ones that failed keep their Try again.
    if (mode === 'add' && !isImporting(job)) {
      void bringIn(true);
      return;
    }
    void run(async () => {
      const all = await load();
      if (all && !all.length && !isImporting(job) && !hasFailed(job)) {
        void bringIn(true);
      }
    }, t('attempts.importFailed'));
  }, [bringIn, focused, job, load, mode, run, t]);
  // Videos land while others are being reviewed. The archive answers in order, so a reading
  // from before an edit never arrives after it.
  useEffect(() => {
    if (loaded) {
      void load().catch(() => {});
    }
  }, [load, loaded, revision]);

  return {
    clips,
    setClips,
    loaded,
    before,
    cancelled,
    isOpening,
    job,
    busy,
    error,
    active,
    isLocked,
    run,
    load,
    recover,
    gate,
    clearError: useCallback(() => setError(undefined), []),
    /** One import at a time. */
    canAdd: !busy && !isImporting(job),
    add: () => {
      if (!lock.current) {
        void bringIn(loaded && !clips.length);
      }
    },
    /** Keeps the videos that are in. */
    stop: (isEmpty: boolean) => {
      stopImport();
      if (isEmpty && !clips.length) {
        setCancelled(true);
      }
    },
  };
}
