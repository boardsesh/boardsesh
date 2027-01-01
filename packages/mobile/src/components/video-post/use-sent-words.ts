import { useTranslation } from 'react-i18next';
import { useCutGoesOnAway } from '../../lib/video-post/cut-goes-on';
import type { PostStatus } from '../../lib/video-post/post-queue';
import type { PostFailure } from '../../lib/video-post/video-post';

export type SentWords = {
  /** How far it is. It counts up while it uploads. */
  line: string;
  /** What to know before leaving the app. */
  note: string | null;
  /** Read out when it changes, so never with a percentage in it. */
  spoken: string;
};

type Sent = { status: PostStatus; percent: number };

/** Where a video is between Post and the climb. Null once it is there. */
export function useSentWords({ status, percent }: Sent): SentWords | null {
  const { t } = useTranslation('video');
  // The system keeps the app running with what a cut needs, so leaving it stops nothing.
  const goesOn = useCutGoesOnAway();
  const reasons: Record<PostFailure, string> = {
    'too-long': t('sent.reason.tooLong'),
    'too-large': t('sent.reason.tooLarge'),
    unreadable: t('sent.reason.unreadable'),
    'no-video': t('sent.reason.noVideo'),
    timeout: t('sent.reason.timeout'),
    expired: t('sent.reason.expired'),
    internal: t('sent.reason.internal'),
    removed: t('sent.reason.removed'),
    unavailable: t('sent.reason.unavailable'),
    'public-confirmation': t('sent.reason.publicConfirmation'),
    'slot-taken': t('archivePublish.occupied'),
    limit: t('sent.reason.limit'),
    rules: t('sent.reason.rules'),
    stopped: t('sent.reason.stopped'),
    'kept-dropping': t('sent.reason.keptDropping'),
    'file-gone': t('sent.reason.fileGone'),
    'phone-full': t('sent.reason.phoneFull'),
  };
  const onItsWay = (line: string, note: string | null = null): SentWords => ({
    line,
    note,
    spoken: note === null ? line : `${line} ${note}`,
  });
  switch (status.kind) {
    case 'preparing':
      return onItsWay(goesOn ? t('sent.preparingAway') : t('sent.preparing'));
    case 'queued':
      return onItsWay(t('sent.queued'));
    case 'waiting-for-signal':
      return onItsWay(t('sent.noSignal'));
    case 'mobile-data-question':
      return onItsWay(t('sent.askTitle'));
    case 'waiting-for-wifi':
      return onItsWay(t('sent.wifi'));
    case 'uploading': {
      const leaving = () => (status.safeToLeave ? null : t('sent.keepsOpen'));
      const note = status.pausedWhileAway ? t('sent.pausedAway') : leaving();
      return {
        ...onItsWay(t('sent.uploading', { percent }), note),
        spoken: [t('sent.uploadingSpoken'), note].filter(Boolean).join(' '),
      };
    }
    case 'paused':
      return onItsWay(t('sent.paused'));
    case 'almost-live':
      return onItsWay(t('sent.almostLive'));
    case 'live':
      return null;
    case 'failed': {
      // Closed before it was ready, the app has nothing left of a video from the picker.
      const notQueued = status.canTryAgain ? t('post.failed') : t('postingNow.again');
      const line = status.reason === 'not-queued' ? status.words || notQueued : reasons[status.reason];
      return { line, note: null, spoken: status.reason === 'removed' ? line : `${t('sent.failed')}. ${line}` };
    }
  }
}
