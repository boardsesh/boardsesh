import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { postingWork } from '../../lib/background-work/shared-work';
import { keepPostsRunning } from '../../lib/video-post/background-work';
import { onClimberAsked } from '../../lib/video-post/climber-asked';
import { cutDone, cutWaitsForApp, subscribeCutDone, subscribeCutting } from '../../lib/video-post/cutting';
import type { PostingNow } from '../../lib/video-post/posting-now';
import { postingRun } from '../../lib/video-post/use-posting-now';
import { videoPosts } from '../../lib/video-post/video-posts';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { showPostedNotice } from '../../notifications/posted-video-notice';
import { postedNoticeWords } from './posted-notice-words';

type Say = TFunction<'video'>;

/** What the card under the clock, or the notification, says: the row in Your videos, with the percent beside it. */
function cardLine(t: Say, { line, number, total, failed, percent }: PostingNow): string {
  switch (line) {
    case 'getting':
      return total > 1 ? t('postingNow.getting', { number, total }) : t('postingNow.gettingOne');
    case 'posting': {
      const which = total > 1 ? t('postingNow.position', { number, total }) : t('postingNow.one');
      return t('postingNow.cardLine', { line: which, percent: percent ?? 0 });
    }
    case 'asks':
      return t('sent.askTitle');
    case 'wifi':
      return t('postingNow.wifi');
    case 'signal':
      return t('postingNow.signal');
    case 'failed':
      return t('postingNow.failed', { count: failed });
  }
}

/**
 * Asks the system to keep the app running while the climber's posts are made ready and go up, so they carry on with
 * the phone locked. Says when the last one is up, if they are not in the app by then. Only on iOS 26 and Android 14
 * and later. In a launch with the `long-tasks` flag on `BackgroundPolicy` does this, for every kind of task.
 */
export function KeepPostsRunning() {
  const { t } = useTranslation('video');
  const { t: tCommon } = useTranslation('common');
  const say = useRef(t);
  say.current = t;
  const sayCommon = useRef(tCommon);
  sayCommon.current = tCommon;
  useEffect(() => {
    if (isLongTasksOn()) {
      return;
    }
    return keepPostsRunning({
      // The card is shared with the check of how videos end: one task covers both.
      work: postingWork,
      posting: { ...postingRun, uploads: () => videoPosts.getState().posts },
      cut: {
        done: cutDone,
        subscribe: subscribeCutDone,
        waitsForApp: cutWaitsForApp,
        subscribeWaits: subscribeCutting,
      },
      asked: onClimberAsked,
      app: {
        isFront: () => AppState.currentState === 'active',
        isAway: () => AppState.currentState === 'background',
        subscribe: (listener) => {
          const subscription = AppState.addEventListener('change', listener);
          return () => subscription.remove();
        },
      },
      words: (posting) => {
        const t = say.current;
        return { title: t('postingNow.cardTitle'), subtitle: cardLine(t, posting) };
      },
      channel: () => {
        const tCommon = sayCommon.current;
        return tCommon('backgroundWork.channel');
      },
      notify: (notice) => showPostedNotice(notice, (shown) => postedNoticeWords(say.current, shown)),
    });
  }, []);
  return null;
}
