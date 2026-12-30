import type { ImportStep } from '../../../components/attempts/open-review';
import { isAtWork } from '../../long-tasks/adapters/import-run-phases';
import type { ImportRun } from '../import-pipeline/state';

export type WizardStep = 'pick' | ImportStep;

/** Something still happens to it by itself, or it holds a question that has to be answered first. */
export const isGoing = (run: Pick<ImportRun, 'phase'>) => isAtWork(run) || run.phase === 'waiting';

type Where = {
  run: Pick<ImportRun, 'phase'> | null;
  /** From the tap on Import until the picker closed. */
  isPicking: boolean;
  /** What they asked for: a tap on a message or on "Needs a look", or the end of the questions. */
  wanted: ImportStep | null;
  /** The cards there are to answer. Null while the videos or the logbook are being read. */
  cards: number | null;
  /**
   * The last page was opened for an import that was over before the app started, so there was no run. Undo there brings
   * the run back to match again, and they stay where they tapped.
   */
  isFromBefore?: boolean;
};

/**
 * The one place that says which screen of the import shows. It follows the run by itself, so a run that ends while
 * they look at it goes on to the questions, or straight to Done when there are none.
 */
export function wizardStep({ run, isPicking, wanted, cards, isFromBefore = false }: Where): WizardStep {
  if (isPicking) {
    return 'pick';
  }
  // Nothing came in. Its page says why, and has Try again.
  if (run?.phase === 'failed' && !cards) {
    return 'working';
  }
  // They are done with it. Undo can put videos in line again for a check, and that is no reason to leave this page.
  if (wanted === 'done' && (isFromBefore || !(run && isAtWork(run)))) {
    return 'done';
  }
  const isOnItsWay = run !== null && isGoing(run);
  if (isOnItsWay && !(wanted === 'check' && cards)) {
    return 'working';
  }
  if (cards === null) {
    // Nothing is known yet. A run that ended stays on its own page for that moment.
    return run && wanted !== 'check' ? 'working' : 'check';
  }
  return cards > 0 ? 'check' : 'done';
}
