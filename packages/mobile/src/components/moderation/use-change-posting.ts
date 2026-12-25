import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import type { ClimbVideoPostingStop } from '../../lib/video-post/climb-video-report-requests';
import { useConfirm } from '../../providers/dialog-provider';

type Climber = ClimbVideoPostingStop['climber'];

/**
 * Stops somebody posting videos, after a question, or lets them post again. One climber at a time.
 * `setPosting` resolves why it did not go through, or null.
 */
export function useChangePosting(setPosting: (climber: Climber, allowed: boolean) => Promise<string | null>) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const tell = useTell();
  const [busyClimberId, setBusyClimberId] = useState<string | null>(null);

  const change = async (climber: Climber, allowed: boolean) => {
    if (busyClimberId !== null) {
      return;
    }
    const name = climber.displayName?.trim() || t('compare.climber');
    const account = captureAuthCredentialGeneration();
    const isSure =
      allowed ||
      (await confirm({
        title: t('review.stopTitle', { name }),
        message: t('review.stopBody'),
        confirmLabel: t('review.stopConfirm'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      }));
    if (!isSure || !isAuthCredentialGenerationCurrent(account)) {
      return;
    }
    setBusyClimberId(climber.id);
    const trouble = await setPosting(climber, allowed);
    setBusyClimberId(null);
    if (trouble !== null) {
      await tell(t('review.failed'));
    }
  };
  const latest = useRef(change);
  latest.current = change;
  const changePosting = useCallback((climber: Climber, allowed: boolean) => void latest.current(climber, allowed), []);
  return { busyClimberId, changePosting };
}
