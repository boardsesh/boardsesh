import { useTranslation } from 'react-i18next';
import type { PostStatus } from '../../lib/video-post/post-queue';
import type { PostFailure } from '../../lib/video-post/video-post';
import type { WhoWatches } from './use-who-watches';

export type SentWords = {
  title: string;
  /** How far it is. It counts up while it uploads. */
  line: string;
  /** What to know before leaving the app. */
  note: string | null;
  /** Read out when it changes, so never with a percentage in it. */
  spoken: string;
};

type Sent = {
  status: PostStatus;
  percent: number;
  audience: WhoWatches;
  /** They went to Instagram from here, so that is where they were while it stood still. */
  wasInInstagram: boolean;
};

/** Everything On its way says about a video, in one place, so nothing says it is live before it is. */
export function useSentWords({ status, percent, audience, wasInInstagram }: Sent): SentWords {
  const { t } = useTranslation('video');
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
    'slot-taken': t('archivePublish.occupied'),
    limit: t('sent.reason.limit'),
    rules: t('sent.reason.rules'),
    stopped: t('sent.reason.stopped'),
    'kept-dropping': t('sent.reason.keptDropping'),
    'file-gone': t('sent.reason.fileGone'),
    'phone-full': t('sent.reason.phoneFull'),
  };
  const onItsWay = (line: string, note: string | null = null): SentWords => ({
    title: t('sent.title'),
    line,
    note,
    spoken: note === null ? line : `${line} ${note}`,
  });
  switch (status.kind) {
    case 'queued':
      return onItsWay(t('sent.queued'));
    case 'waiting-for-signal':
      return onItsWay(t('sent.noSignal'));
    case 'mobile-data-question':
      return onItsWay(t('sent.askTitle'));
    case 'waiting-for-wifi':
      return onItsWay(t('sent.wifi'));
    case 'uploading': {
      const paused = () => (wasInInstagram ? t('sent.pausedInInstagram') : t('sent.pausedAway'));
      const leaving = () => (status.safeToLeave ? null : t('sent.keepsOpen'));
      const note = status.pausedWhileAway ? paused() : leaving();
      return {
        ...onItsWay(t('sent.uploading', { percent }), note),
        spoken: [t('sent.uploadingSpoken'), note].filter(Boolean).join(' '),
      };
    }
    case 'paused':
      return onItsWay(t('sent.paused'));
    case 'almost-live':
      return onItsWay(t('sent.almostLive'));
    case 'live': {
      const line = {
        everyone: t('sent.liveEveryone'),
        followers: t('sent.liveFollowers'),
        wall: t('sent.liveWall'),
        owner: t('sent.liveOwner'),
        'only-you': t('sent.liveOnlyYou'),
        'no-log': t('sent.liveUntilLog'),
        refused: t('sent.liveLogRefused', { change: t('log.change') }),
        'like-log': t('sent.live'),
        unknown: t('sent.live'),
      }[audience];
      return { title: t('sent.posted'), line, note: null, spoken: line };
    }
    case 'failed': {
      const line = reasons[status.reason];
      if (status.reason === 'removed') {
        return { title: t('card.short.deleted'), line, note: null, spoken: line };
      }
      return { title: t('sent.failed'), line, note: null, spoken: `${t('sent.failed')}. ${line}` };
    }
  }
}
