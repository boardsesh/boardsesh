import { useTranslation } from 'react-i18next';
import type { PipelineAnswer, PipelineQuestion } from '../../lib/attempts/import-pipeline/state';
import { useChoose } from '../../providers/dialog-provider';
import { useLinkQuestions } from './use-link-questions';
import { useDataQuestion } from './use-may-fetch';

/** A run's question, in the dialogs that the rest of the app asks it with. Nothing is copied without a tap there. */
export function useClimbAddQuestions() {
  const { t } = useTranslation('video');
  const choose = useChoose();
  const askAboutCopies = useLinkQuestions();
  const askAboutData = useDataQuestion();

  return async ({ about, count, ...question }: PipelineQuestion): Promise<PipelineAnswer> => {
    if (about === 'copies') {
      const bytes = 'bytes' in question ? question.bytes : null;
      const answer = await askAboutCopies({ about: 'many', count, bytes });
      return { about, answer: answer === 'copy' ? 'copy' : 'leave' };
    }
    if (about === 'mobile-data') {
      return { about, answer: (await askAboutData(count)) ? 'use-data' : 'wait' };
    }
    // Not the link question itself: that one also offers a copy, which a run has ruled out by now.
    const answer = await choose<'give-access' | 'leave'>({
      title: t('linking.accessTitle', { count }),
      message: t('linking.accessBody'),
      options: [
        { value: 'give-access', label: t('linked.giveAccess') },
        { value: 'leave', label: t('linking.leave'), cancel: true },
      ],
      cancelValue: 'leave',
    });
    return { about, answer };
  };
}
