import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { DRAWN_FRAME, onTopOf, postFrame } from '@boardsesh/video-edit';
import { announceQueued } from '../../lib/announce-queued';
import { formatBytes } from '../../lib/format-bytes';
import { hapticSuccess } from '../../lib/haptics';
import { canDrawOnVideo } from '../../lib/video-edit/exporter';
import { stickerChoiceOf, useFirstSticker } from '../../lib/video-edit/first-sticker';
import type { PostStatus } from '../../lib/video-post/post-queue';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { useOwnStill } from '../climb-videos/use-own-still';
import { aspectOf } from '../video-compare/stage-layout';
import { useDrawnClip } from '../video-editor/use-drawn-clip';
import { OnItsWay } from './OnItsWay';
import type { VideoDraft } from './open-post-video';
import { useFollowedPost } from './use-followed-post';
import type { SentVideo } from './use-posting';
import { useReelRows } from './use-reel-rows';
import { useSentWords } from './use-sent-words';
import { useVideoRules } from './use-video-rules';
import { useWhoWatches } from './use-who-watches';
import { VideoFrame } from './VideoFrame';

/** For the moment before the queue has said anything about it. */
const QUEUED: PostStatus = { kind: 'queued' };

export type SentStepProps = {
  draft: VideoDraft;
  sent: SentVideo;
  generation: number;
  /** Instagram has the picked file. */
  onHandedOver: () => void;
  onClose: () => void;
};

/** Follows a posted video, and takes it to Instagram. */
export function SentStep({ draft, sent, generation, onHandedOver, onClose }: SentStepProps) {
  const { target, video, bytes } = draft;
  const { i18n } = useTranslation('video');
  const { post, follow } = useFollowedPost(sent.id, target.climb);
  const status = post?.status ?? QUEUED;
  const id = post?.id ?? sent.id;
  const isUp = status.kind === 'almost-live' || status.kind === 'live';
  const audience = useWhoWatches(target, isUp ? id : null, sent.log.uuid);
  // Posting doesn't wait for a phone that is slow to read a frame. Its own copy has the same one.
  const ownStill = useOwnStill(sent.still ? null : post);
  const still = sent.still ?? ownStill;
  const aspect = aspectOf(video);
  // Only this part went up. The queue's own still is of that file, so nothing of it is cut off again.
  const frame = useMemo(() => postFrame(sent.edit, video), [sent.edit, video]);
  const shape = frame && !sent.still ? { aspect: aspectOf(DRAWN_FRAME) } : { aspect, crop: frame };
  const [canDraw] = useState(canDrawOnVideo);
  // What they left on it in the editor. Without the editor's stickers it is what they picked in Settings.
  const firstSticker = useFirstSticker();
  const onTop = canDraw ? onTopOf(sent.edit, target.sticker !== null) : firstSticker;
  const { draw, sheet: stickers } = useDrawnClip({
    target,
    edit: sent.edit,
    aspect,
    generation,
    isDrawn: onTop === 'drawn',
  });
  const { uri: keptUri, edit: keptEdit, clipMs, isCut = false } = post ?? {};
  const kept = useMemo(
    () => (keptUri && keptEdit && clipMs !== undefined ? { uri: keptUri, edit: keptEdit, isCut, clipMs } : null),
    [keptUri, keptEdit, isCut, clipMs],
  );
  const { rows, sheet } = useReelRows({
    target,
    pickedUri: video.uri,
    privateSource: !!draft.archive,
    isSame: draft.archive?.linked?.isSame,
    kept,
    frame,
    edit: sent.edit,
    clipMs: video.seconds * 1000,
    bytes,
    generation,
    startsWith: stickerChoiceOf(onTop),
    draw,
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
          <VideoFrame {...shape}>
            {still ? <Image source={still} style={styles.still} contentFit="cover" /> : null}
          </VideoFrame>
        }
        mobileData={
          status.kind === 'mobile-data-question' || status.kind === 'waiting-for-wifi'
            ? { size: formatBytes(post?.bytes ?? bytes, i18n.language), waits: status.kind === 'waiting-for-wifi' }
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
      {stickers}
    </>
  );
}

const styles = StyleSheet.create({ still: { width: '100%', height: '100%' } });
