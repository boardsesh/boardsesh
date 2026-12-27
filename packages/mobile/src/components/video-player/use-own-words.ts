import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { formatBytes } from '../../lib/format-bytes';
import { hapticSuccess } from '../../lib/haptics';
import type { PostStatus } from '../../lib/video-post/post-queue';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { useVideoWords } from '../climb-videos/use-video-words';
import { useSentWords } from '../video-post/use-sent-words';
import type { WhoWatches } from '../video-post/use-who-watches';

export type OwnWords = {
  line: string | null;
  note: string | null;
  isWrong: boolean;
  action: { title: string; onPress: () => void } | null;
  /** The other answer, when `action` is one of two. */
  other?: { title: string; onPress: () => void } | null;
};

type OwnActions = {
  /** The page in front. Another one waits with its news until it is, and then it is read with the rest. */
  isActive?: boolean;
  /** Its new id, when it goes up as another video. */
  follow: (id: string) => void;
  seeRules: () => void;
  seeWhy: () => void;
  /** Straight after Post. Then it also says that it is up, and who can watch it. */
  receipt?: { audience: WhoWatches; wasInInstagram: boolean } | null;
};

const QUEUED: PostStatus = { kind: 'queued' };

/**
 * How the climber's own video is doing and what they can do about it. Null once it is live, except on the page that
 * comes after Post, and for anyone else's.
 */
export function useOwnWords(
  { id, stage, post, isMine }: ShownVideo,
  { isActive = true, follow, seeRules, seeWhy, receipt = null }: OwnActions,
): OwnWords | null {
  const { t, i18n } = useTranslation('video');
  const card = useVideoWords()({ stage, post });
  const isInQueue = stage.kind !== 'elsewhere' && stage.kind !== 'taken-down';
  const sent = useSentWords({
    status: isInQueue ? stage : QUEUED,
    percent: post?.percent ?? 0,
    audience: receipt?.audience ?? 'unknown',
    wasInInstagram: receipt?.wasInInstagram ?? false,
  });
  const isLive = stage.kind === 'live';
  const read = () => {
    if (stage.kind === 'taken-down') {
      const line = stage.because === 'CHECKING' ? t('player.hidden') : t('player.takenDown');
      return { line, note: null, spoken: line };
    }
    // The size belongs to the question, and a video on another phone has nothing to say but that.
    if (stage.kind === 'mobile-data-question' || stage.kind === 'elsewhere') {
      const line = card?.line ?? '';
      return { line, note: null, spoken: line };
    }
    if (stage.kind === 'waiting-for-wifi' && post) {
      return { ...sent, note: t('sent.askBody', { size: formatBytes(post.bytes, i18n.language) }) };
    }
    // Remove doesn't ask first then, so what it leaves alone is said here.
    return stage.kind === 'failed' && post ? { ...sent, note: t('sent.removeNote') } : sent;
  };
  const { line, note, spoken } = read();

  // What was there when the screen opened is read with it. After that only the news is.
  const last = useRef(spoken);
  useEffect(() => {
    if (isMine && isActive && spoken !== last.current) {
      announceQueued(spoken);
    }
    last.current = spoken;
  }, [isMine, isActive, spoken]);

  const wasLive = useRef(isLive);
  const isReceipt = receipt !== null;
  useEffect(() => {
    if (isReceipt && isLive && !wasLive.current) {
      hapticSuccess();
    }
    wasLive.current = isLive;
  }, [isReceipt, isLive]);

  if (!isMine || (isLive && !isReceipt)) {
    return null;
  }
  if (isLive) {
    return { line: null, note: line, isWrong: false, action: null };
  }
  const action = () => {
    if (stage.kind === 'taken-down') {
      return { title: t('card.seeWhy'), onPress: seeWhy };
    }
    if (stage.kind === 'failed' && stage.reason === 'rules') {
      return { title: t('rules.see'), onPress: seeRules };
    }
    if (stage.kind === 'failed' && stage.canTryAgain) {
      return { title: t('sent.tryAgain'), onPress: () => follow(videoPostActions.tryAgain(id)) };
    }
    return stage.kind === 'mobile-data-question' || stage.kind === 'waiting-for-wifi'
      ? { title: t('sent.postNow'), onPress: () => videoPostActions.allowMobileData(id) }
      : null;
  };
  return {
    line,
    note,
    isWrong: stage.kind === 'failed' || stage.kind === 'taken-down',
    action: action(),
    other:
      stage.kind === 'mobile-data-question'
        ? { title: t('sent.waitForWifi'), onPress: () => videoPostActions.waitForWifi(id) }
        : null,
  };
}
