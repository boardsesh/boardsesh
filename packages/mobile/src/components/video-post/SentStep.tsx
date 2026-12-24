import { useCallback, useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import { formatBytes } from '../../lib/format-bytes';
import { hapticSuccess } from '../../lib/haptics';
import type { PostStatus } from '../../lib/video-post/post-queue';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { useOwnStill } from '../climb-videos/use-own-still';
import { aspectOf } from '../video-compare/stage-layout';
import type { Audience } from './audience';
import { OnItsWay } from './OnItsWay';
import type { VideoDraft } from './open-post-video';
import { useFollowedPost } from './use-followed-post';
import type { SentVideo } from './use-posting';
import { useReelRows } from './use-reel-rows';
import { useSentWords } from './use-sent-words';
import { useVideoRules } from './use-video-rules';
import { VideoFrame } from './VideoFrame';

/** For the moment before the queue has said anything about it. */
const QUEUED: PostStatus = { kind: 'queued' };

type SentStepProps = {
  draft: VideoDraft;
  sent: SentVideo;
  audience: Audience;
  generation: number;
  /** Instagram has the picked file. */
  onHandedOver: () => void;
  onClose: () => void;
};

/** Follows a posted video, and takes it to Instagram. */
export function SentStep({ draft, sent, audience, generation, onHandedOver, onClose }: SentStepProps) {
  const { target, video, bytes } = draft;
  const { i18n } = useTranslation('video');
  const { post, follow } = useFollowedPost(sent.id, target.climb);
  const status = post?.status ?? QUEUED;
  // Posting doesn't wait for a phone that is slow to read a frame. Its own copy has the same one.
  const ownStill = useOwnStill(sent.still ? null : post);
  const still = sent.still ?? ownStill;
  const { rows, sheet } = useReelRows({
    target,
    pickedUri: video.uri,
    keptUri: post?.uri ?? null,
    edit: sent.edit,
    clipMs: video.seconds * 1000,
    bytes,
    generation,
    onOpened: onHandedOver,
  });
  const words = useSentWords({
    status,
    percent: post?.percent ?? 0,
    audience,
    wasInInstagram: rows.reel.hasOpened,
  });
  const { spoken } = words;
  // On Android too: a live region on the line itself would read out every percentage.
  useEffect(() => announceQueued(spoken), [spoken]);
  const isLive = status.kind === 'live';
  useEffect(() => {
    if (isLive) {
      hapticSuccess();
    }
  }, [isLive]);

  const id = post?.id ?? sent.id;
  const { ask: askRules, sheet: rulesSheet } = useVideoRules();
  const needsRules = status.kind === 'failed' && status.reason === 'rules';
  // It goes on by itself once they agree.
  const tryAgain = useCallback(
    () => (needsRules ? askRules(() => {}) : follow(videoPostActions.tryAgain(id))),
    [needsRules, askRules, follow, id],
  );
  const remove = useCallback(() => {
    videoPostActions.discard(id);
    onClose();
  }, [id, onClose]);
  return (
    <>
      <OnItsWay
        target={target}
        words={words}
        still={
          <VideoFrame aspect={aspectOf(video)}>
            {still ? <Image source={still} style={styles.still} contentFit="cover" /> : null}
          </VideoFrame>
        }
        mobileData={
          status.kind === 'mobile-data-question' || status.kind === 'waiting-for-wifi'
            ? { size: formatBytes(bytes, i18n.language), waits: status.kind === 'waiting-for-wifi' }
            : null
        }
        failed={status.kind === 'failed' ? status : null}
        onUseMobileData={() => videoPostActions.allowMobileData(id)}
        onWaitForWifi={() => videoPostActions.waitForWifi(id)}
        onTryAgain={tryAgain}
        onRemove={remove}
        onClose={onClose}
        {...rows}
      />
      {sheet}
      {rulesSheet}
    </>
  );
}

const styles = StyleSheet.create({ still: { width: '100%', height: '100%' } });
