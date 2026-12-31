import NetInfo from '@react-native-community/netinfo';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { cloudDownloads } from '../../lib/attempts/cloud-downloads';
import type { MayFetch } from '../../lib/attempts/open-latest';
import type { Archive } from '../../lib/attempts/use-archive';
import { isMetered } from '../../lib/connectivity/metered';
import { useConfirm } from '../../providers/dialog-provider';

/** Without any network there is nothing to pay for, and the phone says that it is offline by itself. */
export async function costsData(): Promise<boolean> {
  const network = await NetInfo.fetch();
  return network.type !== 'none' && isMetered(network);
}

/** The question itself, once for all of the videos it is about. */
export function useDataQuestion() {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  /** `count` is null for all of a list, when nobody knows yet how many that are. */
  return (count: number | null | 'batch') => {
    // Only Photos knows which of the remaining sends will need a download.
    let message: string;
    if (count === 'batch' || count === 1) {
      message = t('linked.dataBody');
    } else {
      message = count === null ? t('cloud.dataAll') : t('cloud.dataBody', { count });
    }
    return confirm({
      title: t('linked.dataTitle'),
      message,
      confirmLabel: count === 1 ? t('linked.fetch') : t('cloud.getAll'),
      cancelLabel: common('actions.cancel'),
    });
  };
}

type Answer = 'no' | 'yes' | 'data';

/** A video out of iCloud can be hundreds of megabytes, so on mobile data the climber decides. */
export function useAskForData(owner: 'page' | 'queue' = 'page') {
  const question = useDataQuestion();
  const ask = async (isWanted: () => boolean, count: number | null): Promise<Answer> => {
    const isCostly = await costsData();
    // A queued download can outlive its page. A question about mobile data always belongs to the page.
    if (!isWanted() && (owner === 'page' || isCostly)) {
      return 'no';
    }
    if (!isCostly) {
      return 'yes';
    }
    const isYes = await question(count);
    // A yes was about the page they were on.
    return isYes && isWanted() ? 'data' : 'no';
  };
  const latest = useRef(ask);
  useLayoutEffect(() => {
    latest.current = ask;
  });
  // Stays the same, so another language or theme never starts a download over.
  return useCallback((isWanted: () => boolean, count: number | null) => latest.current(isWanted, count), []);
}

const always = () => true;

export function useMayFetch(): MayFetch {
  const ask = useAskForData();
  return useCallback(async (isWanted = always) => (await ask(isWanted, 1)) !== 'no', [ask]);
}

// Recheck the connection for each iCloud copy until the climber actually answers.
// An answer covers just this posting batch and never grants data to the background queue.
export function useBatchFetchPermission(): (count: number) => MayFetch {
  const question = useDataQuestion();
  return (count) => {
    let answer: Promise<boolean> | undefined;
    return async (isWanted = always) => {
      if (!answer) {
        const network = await NetInfo.refresh();
        // Never authorise a Photos request on a disconnected Wi-Fi network.
        // The download could begin on mobile data after the handover.
        if (!isWanted() || network.type === 'none' || network.isConnected === false) {
          return false;
        }
        if (!isMetered(network)) {
          return true;
        }
        answer ??= question(count === 1 ? 1 : 'batch');
      }
      return (await answer) && isWanted();
    };
  };
}

/** Puts videos in the iCloud queue, after a question when that costs them. False when nothing was asked for. */
export function useGetFromCloud(archive: Archive) {
  const ask = useAskForData('queue');
  return useCallback(
    async (ids: readonly string[], { isWanted = always, first = false } = {}) => {
      const answer = await ask(isWanted, ids.length);
      if (answer === 'no' || !archive.current()) {
        return false;
      }
      cloudDownloads(archive).add(ids, { mayUseData: answer === 'data', first });
      return true;
    },
    [archive, ask],
  );
}
