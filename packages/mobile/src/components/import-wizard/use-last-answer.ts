import { useTranslation } from 'react-i18next';
import type { Check } from './use-check';
import { useCheckText } from './use-check-text';

/** The line that takes the last answer back. */
export type LastAnswerLine = { line: string; onUndo: () => void };

/** What they answered last, in words. Null when there is nothing to take back. */
export function useLastAnswer(last: Check['last']): LastAnswerLine | null {
  const { t } = useTranslation('video');
  const textOf = useCheckText();
  if (!last) {
    return null;
  }
  const { said, undo } = last;
  if (said.is === 'skip') {
    return { line: t('check.last.skipped'), onUndo: undo };
  }
  const answer = said.is === 'climb' ? said.name : textOf(said.label);
  return { line: t('check.last.line', { answer }), onUndo: undo };
}
