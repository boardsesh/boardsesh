import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { postedNoticeWords } from '../../../components/video-post/posted-notice-words';
import { scanNoticeWords } from '../../../components/attempts/scan-notice-words';
import { showDownloadDoneNotice } from '../../../notifications/download-done-notice';
import { showPostedNotice } from '../../../notifications/posted-video-notice';
import { wakeDownloads } from '../../../offline/automatic-download-network';
import {
  holdDownloadsInBackground,
  isAppAway,
  onAppAway,
  releaseBackgroundHold,
} from '../../../offline/background-hold';
import { showScanDoneNotice } from '../../../notifications/scan-done-notice';
import { downloadWork, sharedWork } from '../../background-work/shared-work';
import { downloadNoticeWords } from '../adapters/board-download-words';
import { isLongTasksOn } from '../long-tasks-flag';
import { longTasks } from '../registry';
import { cardKinds } from './card-kinds';
import { boardDownloadKind } from './board-download-kind';
import { followDownloadHold } from './download-hold';
import { endingScanKind } from './ending-scan-kind';
import { halts } from './halts';
import { runBackgroundPolicy } from './policy';
import type { AppInFront } from './types';
import { videoPostKind } from './video-post-kind';

const phoneApp: AppInFront = {
  isFront: () => AppState.currentState === 'active',
  isAway: () => AppState.currentState === 'background',
  subscribe: (listener) => {
    const subscription = AppState.addEventListener('change', listener);
    return () => subscription.remove();
  },
};

/**
 * Keeps the app running in the background for every long-running task the climber started, with one card for all of
 * them. Only in a launch with the `long-tasks` flag on: otherwise `KeepPostsRunning` and `KeepScanRunning` do it.
 */
export function BackgroundPolicy() {
  const { t } = useTranslation(['video', 'common', 'boards']);
  const { t: tCommon } = useTranslation('common');
  const say = useRef({ t, tCommon });
  say.current = { t, tCommon };
  useEffect(() => {
    if (!isLongTasksOn()) {
      return;
    }
    const posts = videoPostKind((notice) =>
      showPostedNotice(notice, (shown) => postedNoticeWords(say.current.t, shown)),
    );
    const scan = endingScanKind((end) => showScanDoneNotice(scanNoticeWords(say.current.t, end)));
    const downloads = boardDownloadKind((board) =>
      showDownloadDoneNotice(downloadNoticeWords(say.current.tCommon, board)),
    );
    const stopHold = followDownloadHold({
      tasks: longTasks,
      work: downloadWork,
      isAway: isAppAway,
      onAway: onAppAway,
      hold: holdDownloadsInBackground,
      release: releaseBackgroundHold,
      wake: wakeDownloads,
    });
    const stopPolicy = runBackgroundPolicy({
      // On Android KeepScanRunning owns a separate offline service, including scans inside an import.
      kinds: Platform.OS === 'ios' ? [posts, scan, downloads] : [posts, downloads],
      tasks: longTasks,
      shared: sharedWork,
      halts,
      cardKinds,
      app: phoneApp,
      translate: () => say.current,
    });
    return () => {
      stopPolicy();
      stopHold();
    };
  }, []);
  return null;
}
