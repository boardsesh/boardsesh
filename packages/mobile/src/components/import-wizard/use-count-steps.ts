import { useEffect, useRef, type RefObject } from 'react';
import {
  videoImportAbandoned,
  videoImportChecked,
  videoImportStepReached,
  videoImportTrims,
} from '@boardsesh/analytics';
import type { WizardStep } from '../../lib/attempts/import-wizard/wizard-step';
import { trackVideoImport } from '../../lib/track-video-import';
import type { CheckCounts } from './use-check';

type Visit = {
  step: WizardStep;
  /** How many videos still need an answer. */
  left: number;
  /** About an import, and not about videos that waited since before. */
  isAboutRun: boolean;
  /** Saved with a cut. */
  trimmed: number;
  counts: RefObject<CheckCounts>;
};

/**
 * Counts each step that a visit reaches, once. The rest goes out when the screen goes away: what they did with the
 * questions, the cuts, and whether they left while it still asked.
 */
export function useCountSteps({ step, left, isAboutRun, trimmed, counts }: Visit) {
  const reached = useRef(new Set<WizardStep>());
  const latest = useRef({ step, left, isAboutRun, trims: 0 });
  // One that is whole again was cut all the same.
  latest.current = { step, left, isAboutRun, trims: Math.max(latest.current.trims, trimmed) };
  useEffect(() => {
    if (!reached.current.has(step)) {
      reached.current.add(step);
      trackVideoImport(videoImportStepReached(step));
    }
  }, [step]);
  useEffect(
    () => () => {
      const last = latest.current;
      const { untrimmed, ...did } = counts.current;
      if (reached.current.has('check')) {
        trackVideoImport(videoImportChecked({ from: last.isAboutRun ? 'import' : 'leftover', ...did }));
      }
      if (last.trims || untrimmed) {
        trackVideoImport(videoImportTrims({ applied: last.trims, undone: untrimmed }));
      }
      if (last.step === 'check' && last.left > 0) {
        trackVideoImport(videoImportAbandoned(last.left));
      }
    },
    [counts],
  );
}
