import { useTranslation } from 'react-i18next';
import type { CheckWords } from './ReviewEndings';
import type { BatchTurns } from './use-batch-turns';

/** Keep editing the proposed clips separate from scanning for sends and saving answers. */
export function useBatchTurnWords(check?: BatchTurns): CheckWords | undefined {
  const { t } = useTranslation('video');
  if (!check) {
    return;
  }
  const { progress, stop, pending, failed, found, reviewed, mismatched, disabled, review, start } = check;
  if (progress) {
    return {
      actions: [{ label: t('bulk.stopScan', progress), onPress: stop, disabled: false, testID: 'stop-tries' }],
      note: t('turns.finding'),
    };
  }
  const actions = [];
  if (found) {
    actions.push({
      label: t('turns.checkBreaks', { number: found }),
      onPress: review,
      disabled,
      testID: 'review-tries',
    });
  }
  if (pending) {
    actions.push({ label: t('turns.batch', { number: pending }), onPress: start, disabled, testID: 'find-tries' });
  }
  const notes = [];
  if (check.cooling && pending) {
    notes.push(t('turns.cooling'));
  } else if (failed) {
    notes.push(t('turns.skipped', { number: failed }));
  }
  if (mismatched) {
    notes.push(t('bulk.scanTiming', { number: mismatched }));
  }
  if (!notes.length) {
    if (pending) {
      return { actions, note: t('turns.longVideos') };
    }
    if (found) {
      return { actions, note: t('turns.found') };
    }
    return { actions, note: reviewed ? t('turns.reopen') : t('turns.noBreaks') };
  }
  return { actions, note: notes.join(' ') };
}
