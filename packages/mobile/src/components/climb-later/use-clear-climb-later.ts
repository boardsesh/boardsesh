import { useCallback } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { isNetworkError } from '@boardsesh/offline-sync/error-classification';
import { useTranslation } from 'react-i18next';
import { clearClimbLater } from '../../lib/climb-later/climb-later-session';
import { useConfirm } from '../../providers/dialog-provider';
import { useToast } from '../../providers/toast-provider';

/**
 * Clear list, behind its confirm. It counts climbs, those sent since included,
 * and names the sent ones, or its number would not match the page behind it.
 */
export function useClearClimbLater(): () => void {
  const { t } = useTranslation('playlists');
  const confirm = useConfirm();
  const { showToast } = useToast();

  return useCallback(() => {
    // A clear has no outbox: hours later it would take off climbs saved since.
    const sayItNeedsConnection = () => showToast(t('library.smart.climbLater.clear.needsConnection'), 'error');
    const run = async () => {
      if (!onlineManager.isOnline()) {
        sayItNeedsConnection();
        return;
      }
      // Null when this phone cannot say how many were sent: nothing to name then.
      const sentCount = climbLaterStore.getSentCount() ?? 0;
      const count = climbLaterStore.getCount() + sentCount;
      const confirmed = await confirm({
        title:
          count > 0
            ? t('library.smart.climbLater.clear.title', { count })
            : t('library.smart.climbLater.clear.titleUnknown'),
        message:
          sentCount > 0
            ? t('library.smart.climbLater.clear.messageWithSent', { count: sentCount })
            : t('library.smart.climbLater.clear.message'),
        confirmLabel: t('library.smart.climbLater.clear.action'),
        cancelLabel: t('common:actions.cancel'),
        destructive: true,
      });
      if (!confirmed) {
        return;
      }
      try {
        const outcome = await clearClimbLater();
        if (outcome === 'cleared') {
          showToast(t('library.smart.climbLater.clear.done'), 'success');
        } else if (outcome === 'unfinished') {
          showToast(t('library.smart.climbLater.clear.unfinished'), 'error');
        }
      } catch (error) {
        if (isNetworkError(error)) {
          sayItNeedsConnection();
        } else {
          showToast(t('library.smart.climbLater.clear.failed'), 'error');
        }
      }
    };
    void run();
  }, [confirm, showToast, t]);
}
