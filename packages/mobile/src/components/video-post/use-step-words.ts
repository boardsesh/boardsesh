import { useTranslation } from 'react-i18next';

/** Of the sends that need a look, which can be fewer than there are to post. */
export type PostStepOf = { index: number; total: number; onLeaveOut: () => void };

/** "1 of 2 to check", or nothing for a send on its own. */
export function useStepWords(step: PostStepOf | null): string | undefined {
  const { t } = useTranslation('video');
  if (!step) {
    return undefined;
  }
  return step.total > 1 ? t('sendBatch.step', { index: step.index, total: step.total }) : t('sendBatch.stepOne');
}
