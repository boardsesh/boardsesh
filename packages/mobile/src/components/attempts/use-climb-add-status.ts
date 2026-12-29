import { useTranslation } from 'react-i18next';
import { isWorking, type ImportRun, type PipelineQuestion } from '../../lib/attempts/import-pipeline/state';
import type { ImportStatusLine } from '../your-videos/ImportStatusLines';

type Doing = { ask: (run: string, question: PipelineQuestion) => void; stop: () => void };

/**
 * How far a run is, with Stop, and that it waits for an answer. No screen of the pipeline's own asks yet. The line
 * only says so: the question itself is a dialog, so that no stray tap copies or uses mobile data.
 */
export function useClimbAddStatus() {
  const { t } = useTranslation('video');

  const progressOf = ({ phase, picked, progress }: ImportRun) => {
    const at = ({ done, total }: { done: number; total: number }) => ({ number: Math.min(total, done + 1), total });
    if (phase === 'copying') {
      const { number, total } = at(progress.copying);
      return `${t('bulk.importing', { index: number, total })} ${t('bulk.arriving.keepsGoing', { count: total })}`;
    }
    if (phase === 'fetching-cloud') {
      return t('cloud.getting', at(progress['fetching-cloud']));
    }
    return picked ? t('bulk.arriving.getting', { count: picked }) : t('bulk.arriving.opening');
  };

  return (run: ImportRun, { ask, stop }: Doing): ImportStatusLine[] => {
    const [question] = run.questions;
    return [
      ...(isWorking(run.phase)
        ? [{ text: progressOf(run), action: { label: t('bulk.arriving.stop'), onPress: stop } }]
        : []),
      ...(question
        ? [
            {
              text: t('bulk.arriving.asks', { count: question.count }),
              action: { label: t('bulk.arriving.answer'), onPress: () => ask(run.id, question) },
            },
          ]
        : []),
    ];
  };
}
