import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { PostStatus } from '../../lib/video-post/post-queue';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { useVideoWords } from '../climb-videos/use-video-words';
import { useSentWords } from '../video-post/use-sent-words';

export type OwnWords = {
  line: string;
  note: string | null;
  isWrong: boolean;
  action: { title: string; onPress: () => void } | null;
};

type OwnActions = {
  /** The page in front. Another one waits with its news until it is, and then it is read with the rest. */
  isActive?: boolean;
  /** Its new id, when it goes up as another video. */
  follow: (id: string) => void;
  seeRules: () => void;
  seeWhy: () => void;
};

const QUEUED: PostStatus = { kind: 'queued' };

/** How the climber's own video is doing and what they can do about it. Null once it is live, and for anyone else's. */
export function useOwnWords(
  { id, stage, post, isMine }: ShownVideo,
  { isActive = true, follow, seeRules, seeWhy }: OwnActions,
): OwnWords | null {
  const { t } = useTranslation('video');
  const card = useVideoWords()({ stage, post });
  const isInQueue = stage.kind !== 'elsewhere' && stage.kind !== 'taken-down';
  const sent = useSentWords({
    status: isInQueue ? stage : QUEUED,
    percent: post?.percent ?? 0,
    audience: 'unknown',
    wasInInstagram: false,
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
    return sent;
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

  if (!isMine || isLive) {
    return null;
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
  return { line, note, isWrong: stage.kind === 'failed' || stage.kind === 'taken-down', action: action() };
}
