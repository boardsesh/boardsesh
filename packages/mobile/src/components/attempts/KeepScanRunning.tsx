import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { scanWork } from '../../lib/background-work/shared-work';
import { keepScanRunning } from '../../lib/attempts/keep-scan-running';
import { scanRun } from '../../lib/attempts/scan-run';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { showScanDoneNotice } from '../../notifications/scan-done-notice';
import { scanNoticeWords } from './scan-notice-words';

const isScanning = () => scanRun.now() !== null;

/**
 * Asks the system to keep the app running while the iPhone checks how the climber's videos end, so the check carries
 * on with the phone locked, and says when it is done if they are not in the app by then. iOS 26 and later only:
 * Android has no such check. The phone also stays awake while it runs, whatever screen is open: before iOS 26 a phone
 * that locks itself pauses the check. With the `long-tasks` flag off it only runs while its review is in front.
 * With it on, `BackgroundPolicy` asks the system and says when it is done, and `KeepTasksAwake` keeps the phone awake.
 */
export function KeepScanRunning() {
  const isAtWork = useSyncExternalStore(scanRun.subscribe, isScanning, isScanning);
  useKeepAwakeWhile(isAtWork && !isLongTasksOn(), 'ending-scan');
  const { t } = useTranslation('video');
  const say = useRef(t);
  say.current = t;
  useEffect(() => {
    if (Platform.OS !== 'ios' || isLongTasksOn()) {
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
      // The card waits for this before it lets the app go.
      notify: (end) => showScanDoneNotice(scanNoticeWords(say.current, end)),
    });
  }, []);
  return null;
}
