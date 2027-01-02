import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { gymWifiRemoved } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportHandledError } from '../../lib/error-reporting';
import { removeGuestWifi } from '../../lib/guest-wifi/guest-wifi-requests';
import { refreshGuestWifi } from '../../lib/guest-wifi/use-gym-guest-wifi';
import { useConfirm } from '../../providers/dialog-provider';
import type { WifiNews } from './use-gym-wifi';

/** Deletes the gym's network, once they are sure. For whoever can edit the gym (`viewerCanRemove`). */
export function useRemoveGymWifi(gymUuid: string, tell: (news: WifiNews) => void): () => void {
  const { t } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  const client = useQueryClient();
  const confirm = useConfirm();
  const isRemoving = useRef(false);
  const remove = async () => {
    if (isRemoving.current) {
      return;
    }
    isRemoving.current = true;
    const account = captureAuthCredentialGeneration();
    const isSure = await confirm({
      title: t('mobile.gymWifi.remove.title'),
      message: t('mobile.gymWifi.remove.body'),
      confirmLabel: t('mobile.gymWifi.remove.confirm'),
      cancelLabel: common('actions.cancel'),
      destructive: true,
    });
    if (isSure && isAuthCredentialGenerationCurrent(account)) {
      try {
        await removeGuestWifi(gymUuid);
        const event = gymWifiRemoved();
        track(event.name, event.properties);
      } catch (error) {
        reportHandledError(error, { tags: { source: 'gym-wifi', op: 'remove' } });
        if (isAuthCredentialGenerationCurrent(account)) {
          tell({ text: t('mobile.gymWifi.remove.failed'), tone: 'error' });
        }
      }
      // Also after a failure: it may have gone all the same, with only the answer lost.
      void refreshGuestWifi(client);
    }
    isRemoving.current = false;
  };
  const latest = useRef(remove);
  latest.current = remove;
  return useCallback(() => void latest.current(), []);
}
