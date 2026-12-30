import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import type { ImportRun, PipelineAnswer, PipelineQuestion } from '../../lib/attempts/import-pipeline/state';
import { formatStorageSize } from '../../lib/format-storage-size';
import { useChoose } from '../../providers/dialog-provider';

/** What a run has to know before it spends mobile data or room on this phone, each in one dialog. */
export function useAskRunQuestion() {
  const { t } = useTranslation('video');
  const choose = useChoose();
  return useCallback(
    async (question: PipelineQuestion): Promise<PipelineAnswer> => {
      const { count } = question;
      switch (question.about) {
        case 'mobile-data': {
          const answer = await choose<'use-data' | 'wait'>({
            title: t('wizard.ask.dataTitle', { count }),
            message: t('wizard.ask.dataBody'),
            options: [
              { value: 'use-data', label: t('wizard.ask.useData') },
              { value: 'wait', label: t('wizard.ask.wait'), cancel: true },
            ],
            cancelValue: 'wait',
          });
          return { about: 'mobile-data', answer };
        }
        case 'photos-access': {
          const answer = await choose<'give-access' | 'leave'>({
            title: t('linking.accessTitle', { count }),
            message: t('wizard.ask.accessBody'),
            options: [
              { value: 'give-access', label: t('linked.giveAccess') },
              { value: 'leave', label: t('linking.leave'), cancel: true },
            ],
            cancelValue: 'leave',
          });
          return { about: 'photos-access', answer };
        }
        case 'copies': {
          const { bytes } = question;
          const answer = await choose<'copy' | 'leave'>({
            title: t('wizard.ask.roomTitle', { count }),
            message:
              bytes === null ? t('wizard.ask.room') : t('wizard.ask.roomSize', { size: formatStorageSize(bytes) }),
            options: [
              { value: 'copy', label: t('wizard.ask.importAnyway') },
              { value: 'leave', label: t('linking.leave'), cancel: true },
            ],
            cancelValue: 'leave',
          });
          return { about: 'copies', answer };
        }
        default: {
          const unknown: never = question;
          return unknown;
        }
      }
    },
    [choose, t],
  );
}

/** Asks what the run wants to know, one question at a time, as long as this screen is the one in front. */
export function useRunQuestions(run: ImportRun | null, isInFront: boolean, onProblem: (words: string) => void) {
  const { t } = useTranslation('video');
  const ask = useAskRunQuestion();
  const isAsking = useRef(false);
  const id = run?.id;
  const question = run?.questions[0];
  const about = question?.about;
  useEffect(() => {
    if (!isInFront || !id || !question || isAsking.current) {
      return;
    }
    isAsking.current = true;
    void ask(question)
      .then(async (reply) => {
        isAsking.current = false;
        // Another run can have taken its place while the dialog was up.
        if (importPipeline.snapshot()?.id === id) {
          await importPipeline.answer(reply);
        }
      })
      .catch(() => {
        isAsking.current = false;
        onProblem(t('attempts.importFailed'));
      });
    // A question is a new object with each step of the run. What it is about says whether it is another one.
  }, [isInFront, id, about]);
}
