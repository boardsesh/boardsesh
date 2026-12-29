import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { scanWork } from '../../lib/background-work/shared-work';
import { keepScanRunning } from '../../lib/attempts/keep-scan-running';
import { scanRun } from '../../lib/attempts/scan-run';
import { showScanDoneNotice } from '../../notifications/scan-done-notice';

const isScanning = () => scanRun.now() !== null;

/**
 * Asks the system to keep the app running while the iPhone checks how the climber's videos end, so the check carries
 * on with the phone locked, and says when it is done if they are not in the app by then. iOS 26 and later only:
 * Android has no such check. The phone also stays awake while it runs, whatever screen is open: before iOS 26 a phone
 * that locks itself pauses the check. With the `long-tasks` flag off it only runs while its review is in front.
 */
export function KeepScanRunning() {
  useKeepAwakeWhile(useSyncExternalStore(scanRun.subscribe, isScanning, isScanning), 'ending-scan');
  const { t } = useTranslation('video');
  const say = useRef(t);
  say.current = t;
  useEffect(() => {
    if (Platform.OS !== 'ios') {
      return;
    }
    return keepScanRunning({
      work: scanWork,
      scan: scanRun,
      app: {
        isFront: () => AppState.currentState === 'active',
        isAway: () => AppState.currentState === 'background',
        subscribe: (listener) => {
          const subscription = AppState.addEventListener('change', listener);
          return () => subscription.remove();
        },
      },
      words: ({ checked, total }) => {
        const t = say.current;
        return { title: t('bulk.cardTitle'), subtitle: t('bulk.cardLine', { checked, total }) };
      },
      notify: ({ checked, likely }) => {
        const t = say.current;
        // The card waits for this before it lets the app go.
        return showScanDoneNotice({
          title: t('bulk.noticeChecked', { count: checked }),
          ...(likely > 0 ? { body: t('bulk.watchSends', { count: likely }) } : {}),
        });
      },
    });
  }, []);
  return null;
}
