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
 * Android scans use a local foreground service independent of network transfers, even when an import owns the
 * long-task row. With long tasks enabled, iOS shares a card through BackgroundPolicy and KeepTasksAwake handles
 * the screen on both platforms.
 */
export function KeepScanRunning() {
  const isAtWork = useSyncExternalStore(scanRun.subscribe, isScanning, isScanning);
  useKeepAwakeWhile(isAtWork && !isLongTasksOn(), 'ending-scan');
  const { t } = useTranslation('video');
  const say = useRef(t);
  say.current = t;
  const { t: tCommon } = useTranslation('common');
  const channel = useRef(tCommon);
  channel.current = tCommon;
  useEffect(() => {
    if (Platform.OS !== 'android' && (Platform.OS !== 'ios' || isLongTasksOn())) {
      return;
    }
    return keepScanRunning({
      work: scanWork,
      channel: () => {
        const tCommon = channel.current;
        return tCommon('backgroundWork.channel');
      },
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
