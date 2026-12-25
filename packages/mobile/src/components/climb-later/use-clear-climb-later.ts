import { useCallback } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { isNetworkError } from '@boardsesh/offline-sync/error-classification';
import { useTranslation } from 'react-i18next';
import { clearClimbLater } from '../../lib/climb-later/climb-later-session';
import { useConfirm } from '../../providers/dialog-provider';
import { useToast } from '../../providers/toast-provider';

/**
 * Clear list, behind its confirm. `heldCount` is every save, the climbs sent
 * since included, or null when the phone cannot say; `shownCount` is what the
 * list shows. The confirm names the sent ones, or its number would not match
 * the page behind it.
 */
export function useClearClimbLater(heldCount: number | null, shownCount: number): () => void {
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
      const count = heldCount ?? shownCount;
      const sentCount = count - shownCount;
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
        await clearClimbLater();
        showToast(t('library.smart.climbLater.clear.done'), 'success');
      } catch (error) {
        if (isNetworkError(error)) {
          sayItNeedsConnection();
        } else {
          showToast(t('library.smart.climbLater.clear.failed'), 'error');
        }
      }
    };
    void run();
  }, [heldCount, shownCount, confirm, showToast, t]);
}
