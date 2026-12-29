import { useTranslation } from 'react-i18next';
import type { ImportRun, PipelineAnswer, PipelineQuestion } from '../../lib/attempts/import-pipeline/state';
import { isWorking } from '../../lib/attempts/import-pipeline/state';
import { formatStorageSize } from '../../lib/format-storage-size';
import type { ImportStatusLine } from '../your-videos/LibraryMessages';

type Answering = { answer: (reply: PipelineAnswer) => void; stop: () => void };

/** How far a run is, with Stop, and whatever it asks. No screen of the pipeline's own asks yet. */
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

  const questionOf = (question: PipelineQuestion, answer: Answering['answer']): ImportStatusLine => {
    const { about, count } = question;
    if (about === 'copies') {
      const space =
        question.bytes === null
          ? t('linking.copySpace')
          : t('linking.copySize', { size: formatStorageSize(question.bytes) });
      return {
        text: `${t('linking.manyTitle', { count })}. ${t('linking.manyBody')} ${space}`,
        actions: [
          { label: t('linking.copy'), onPress: () => answer({ about, answer: 'copy' }) },
          { label: t('linking.leave'), onPress: () => answer({ about, answer: 'leave' }) },
        ],
      };
    }
    if (about === 'photos-access') {
      return {
        text: `${t('linking.accessTitle', { count })}. ${t('linking.accessBody')}`,
        actions: [
          { label: t('linked.giveAccess'), onPress: () => answer({ about, answer: 'give-access' }) },
          { label: t('linking.leave'), onPress: () => answer({ about, answer: 'leave' }) },
        ],
      };
    }
    return {
      text: t('cloud.dataBody', { count }),
      actions: [
        { label: t('cloud.useData'), onPress: () => answer({ about, answer: 'use-data' }) },
        { label: t('cloud.notNow'), onPress: () => answer({ about, answer: 'wait' }) },
      ],
    };
  };

  return (run: ImportRun, { answer, stop }: Answering): ImportStatusLine[] => [
    ...(isWorking(run.phase)
      ? [{ text: progressOf(run), actions: [{ label: t('bulk.arriving.stop'), onPress: stop }] }]
      : []),
    ...run.questions.map((question) => questionOf(question, answer)),
  ];
}
