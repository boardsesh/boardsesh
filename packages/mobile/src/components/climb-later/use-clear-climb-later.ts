import { useCallback, useRef } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { isNetworkError } from '@boardsesh/offline-sync/error-classification';
import type { ClimbLaterClearScope } from '@boardsesh/shared-schema';
import { useTranslation } from 'react-i18next';
import { clearClimbLater, planClimbLaterClear } from '../../lib/climb-later/climb-later-clear';
import { useConfirm } from '../../providers/dialog-provider';
import { useToast } from '../../providers/toast-provider';

/**
 * Clear list and Remove sent climbs, each behind a confirm that says how many
 * climbs go. The server counts them when the confirm opens, which the list shows
 * while it lasts (`climb-later-clear-state.ts`). When more would go by the time they
 * confirm, none do and they are asked again. What went is in the toast. The confirm
 * also says which climbs will stay because this phone never got them to the server.
 */
export function useClearClimbLater(): (scope: ClimbLaterClearScope) => void {
  const { t } = useTranslation('playlists');
  const confirm = useConfirm();
  const { showToast } = useToast();
  const isBusyRef = useRef(false);

  return useCallback(
    (scope) => {
      // A clear has no outbox: hours later it would take off climbs saved since.
      const sayItNeedsConnection = () => showToast(t('library.smart.climbLater.clear.needsConnection'), 'error');
      const sayHowMany = (count: number) =>
        count > 0
          ? showToast(t('library.smart.climbLater.clear.done', { count }), 'success')
          : showToast(t('library.smart.climbLater.clear.nothing'), 'info');

      const askAndClear = async (isAskedAgain: boolean): Promise<void> => {
        if (!onlineManager.isOnline()) {
          sayItNeedsConnection();
          return;
        }
        const plan = await planClimbLaterClear();
        if (plan === 'syncing') {
          showToast(t('library.smart.climbLater.clear.syncing'), 'error');
          return;
        }
        if (!plan) {
          return;
        }
        const { climbCount, sentCount } = plan;
        const count = scope === 'SENT' ? sentCount : climbCount;
        const leftBehindCount = plan.leftBehind[scope];
        const leftBehind =
          leftBehindCount > 0 && t('library.smart.climbLater.clear.leftBehind', { count: leftBehindCount });
        if (count === 0) {
          if (leftBehind) {
            showToast(leftBehind, 'info');
          } else {
            sayHowMany(0);
          }
          return;
        }
        const isSentOnly = scope === 'SENT';
        const message =
          !isSentOnly && sentCount > 0
            ? t('library.smart.climbLater.clear.messageWithSent', { count: sentCount })
            : t('library.smart.climbLater.clear.message');
        const confirmed = await confirm({
          title: isSentOnly
            ? t('library.smart.climbLater.removeSent.title', { count })
            : t('library.smart.climbLater.clear.title', { count }),
          message: [isAskedAgain && t('library.smart.climbLater.clear.changed'), message, leftBehind]
            .filter(Boolean)
            .join(' '),
          confirmLabel: isSentOnly
            ? t('library.smart.climbLater.removeSent.action')
            : t('library.smart.climbLater.clear.action'),
          cancelLabel: t('common:actions.cancel'),
          destructive: true,
        });
        const removedCount = confirmed ? await clearClimbLater(plan, scope) : null;
        if (removedCount === 'changed') {
          await askAndClear(true);
        } else if (removedCount !== null) {
          sayHowMany(removedCount);
        }
      };

      if (isBusyRef.current) {
        return;
      }
      isBusyRef.current = true;
      void askAndClear(false)
        .catch((error: unknown) => {
          if (isNetworkError(error)) {
            sayItNeedsConnection();
          } else {
            showToast(t('library.smart.climbLater.clear.failed'), 'error');
          }
        })
        .finally(() => {
          isBusyRef.current = false;
        });
    },
    [confirm, showToast, t],
  );
}
