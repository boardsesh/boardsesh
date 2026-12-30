import type { Archive } from '../archive';
import { newPass } from '../check-questions/queue';
import { importPipeline } from '../import-pipeline/pipeline';
import { createAnswerQueue, type AnswerQueue } from './answer-queue';

let kept: { archive: Archive; runId: string; answers: AnswerQueue } | null = null;

/**
 * The answers about a run, from where they were left: the pipeline has the pass of every answer that landed, also
 * after a restart. One queue for as long as something is being written, so a screen that is closed and opened again
 * has those too. Without a run nothing is written down, and each visit starts anew.
 */
export function answersFor(archive: Archive, runId: string | null): AnswerQueue {
  if (runId === null) {
    return createAnswerQueue(newPass, () => {});
  }
  const stored = importPipeline.pass() ?? newPass;
  if (kept?.archive === archive && kept.runId === runId) {
    if (kept.answers.isBusy() || kept.answers.landed() === stored) {
      return kept.answers;
    }
  }
  const answers = createAnswerQueue(stored, (landed) => {
    // Another run can have taken its place while this was being written.
    if (importPipeline.snapshot()?.id === runId) {
      importPipeline.setPass(landed);
    }
  });
  kept = { archive, runId, answers };
  return answers;
}
