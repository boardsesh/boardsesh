import NetInfo from '@react-native-community/netinfo';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { MayFetch } from '../../lib/attempts/open-latest';
import { isMetered } from '../../lib/connectivity/metered';
import { useConfirm } from '../../providers/dialog-provider';

/** Without any network there is nothing to pay for, and the phone says that it is offline by itself. */
export async function costsData(): Promise<boolean> {
  const network = await NetInfo.fetch();
  return network.type !== 'none' && isMetered(network);
}

/** A video out of iCloud can be hundreds of megabytes, so on mobile data the climber decides. */
export function useMayFetch(): MayFetch {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const ask: MayFetch = async (isWanted = () => true) => {
    const isCostly = await costsData();
    // The phone can take a moment to say so, and by then they can be on another page.
    if (!isWanted()) {
      return false;
    }
    return (
      !isCostly ||
      confirm({
        title: t('linked.dataTitle'),
        message: t('linked.dataBody'),
        confirmLabel: t('linked.fetch'),
        cancelLabel: common('actions.cancel'),
      })
    );
  };
  const latest = useRef(ask);
  useLayoutEffect(() => {
    latest.current = ask;
  });
  // Stays the same, so another language or theme never starts a download over.
  return useCallback((isWanted) => latest.current(isWanted), []);
}
