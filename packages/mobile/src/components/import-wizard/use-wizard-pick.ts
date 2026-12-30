import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoImportStarted } from '@boardsesh/analytics';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import { isWorking, type ImportRun } from '../../lib/attempts/import-pipeline/state';
import { trackVideoImport } from '../../lib/track-video-import';
import { hadNoPicker, hadNoRoom, openIntake } from '../attempts/open-intake';
import type { ReviewIntent } from '../attempts/open-review';
import { useImportGate } from '../attempts/use-import-gate';

type Options = {
  intent: Pick<ReviewIntent, 'archive' | 'mode' | 'surface' | 'session'>;
  run: ImportRun | null;
  isInFront: boolean;
  onClose: () => void;
};

/** From the tap on Import to a run that has its videos. */
export function useWizardPick({ intent, run, isInFront, onClose }: Options) {
  const { archive, mode, surface, session } = intent;
  const { t } = useTranslation('video');
  const gate = useImportGate();
  const { pass } = gate;
  /** An import is at work already, so this visit shows that one. One that only waits makes room for the next. */
  const [isTaken, setTaken] = useState(() => mode === 'add' && run !== null && run.picked > 0 && isWorking(run.phase));
  const [isOpen, setOpen] = useState(mode === 'add' && !isTaken);
  const [hasLeft, setLeft] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isHere = useRef(true);
  const isAsking = useRef(false);
  const hasStarted = useRef(false);
  /** The run from before the picker, which is still the live one until something is chosen. */
  const before = useRef(run?.id);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  const pick = useCallback(async () => {
    if (isAsking.current) {
      return;
    }
    isAsking.current = true;
    setProblem(null);
    setOpen(true);
    trackVideoImport(videoImportStarted(surface));
    try {
      const way = await pass();
      const isWanted = () => isHere.current && archive.current();
      const outcome =
        way && isWanted()
          ? await importPipeline.start((opening) => openIntake({ ...opening, way, isHere: isWanted }), { session })
          : 'dismissed';
      if (!isWanted()) {
        return;
      }
      if (outcome === 'busy') {
        setTaken(true);
        setOpen(false);
      } else if (outcome === 'started') {
        setOpen(false);
      } else {
        setLeft(true);
      }
    } catch (failure) {
      const isFull = await hadNoRoom(failure);
      if (isHere.current) {
        const words = hadNoPicker(failure) ? t('bulk.arriving.noPicker') : t('attempts.importFailed');
        setProblem(isFull ? t('wizard.pick.tooMany') : words);
      }
    } finally {
      isAsking.current = false;
    }
  }, [archive, pass, session, surface, t]);

  useEffect(() => {
    if (isInFront && isOpen && !hasStarted.current) {
      hasStarted.current = true;
      void pick();
    }
  }, [isInFront, isOpen, pick]);
  useEffect(() => {
    // A shared video can take the place of the picker. Never close that one's screen.
    if (isInFront && hasLeft) {
      onClose();
    }
  }, [isInFront, hasLeft, onClose]);

  // `start` answers when everything is in. The picker closed long before that.
  const hasPicked = run !== null && run.picked > 0 && run.id !== before.current;
  return { gate, isPicking: isOpen && !hasPicked, isTaken, problem, again: pick };
}
export type WizardPick = ReturnType<typeof useWizardPick>;
