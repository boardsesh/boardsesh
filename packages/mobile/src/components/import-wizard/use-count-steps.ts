import { useEffect, useRef } from 'react';
import { videoImportAbandoned, videoImportStepReached } from '@boardsesh/analytics';
import type { WizardStep } from '../../lib/attempts/import-wizard/wizard-step';
import { trackVideoImport } from '../../lib/track-video-import';

/**
 * Counts each step that a visit reaches, once. And the questions they left: the screen went away while it asked.
 * `left`: how many videos still need an answer.
 */
export function useCountSteps(step: WizardStep, left: number) {
  const reached = useRef(new Set<WizardStep>());
  const latest = useRef({ step, left });
  latest.current = { step, left };
  useEffect(() => {
    if (!reached.current.has(step)) {
      reached.current.add(step);
      trackVideoImport(videoImportStepReached(step));
    }
  }, [step]);
  useEffect(
    () => () => {
      const last = latest.current;
      if (last.step === 'check' && last.left > 0) {
        trackVideoImport(videoImportAbandoned(last.left));
      }
    },
    [],
  );
}
