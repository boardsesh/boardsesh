import type { TFunction } from 'i18next';
import type { PostedNotice } from '../../lib/video-post/background-card';

/** What the phone says about posts that are done, to a climber who is not in the app. */
export function postedNoticeWords(t: TFunction<'video'>, notice: PostedNotice): string {
  if (notice.kind === 'failed') {
    return t('postingNow.noticeFailed');
  }
  return notice.climbName === null
    ? t('postingNow.toast', { count: notice.count })
    : t('postingNow.noticeUp', { climbName: notice.climbName });
}
