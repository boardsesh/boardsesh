import { useCallback, useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { announceQueued } from '../../lib/announce-queued';
import { formatBytes } from '../../lib/format-bytes';
import { hapticSelection, hapticSuccess } from '../../lib/haptics';
import type { PostStatus } from '../../lib/video-post/post-queue';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { aspectOf } from '../video-compare/stage-layout';
import type { Audience } from './audience';
import { OnItsWay } from './OnItsWay';
import type { VideoDraft } from './open-post-video';
import { useFollowedPost } from './use-followed-post';
import type { SentVideo } from './use-posting';
import { useReelLinkSheet } from './use-reel-link-sheet';
import { useReelShare } from './use-reel-share';
import { useSentWords } from './use-sent-words';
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
  const { climb, caption } = target;
  const { boardName, uuid, angle } = climb;
  const { i18n } = useTranslation('video');
  const { post, follow } = useFollowedPost(sent.id, climb);
  const [isCaptionCopied, setCaptionCopied] = useState(false);
  const opened = useCallback(() => {
    // On its way to Instagram the video took the clipboard, so the caption is no longer on it.
    setCaptionCopied(false);
    onHandedOver();
  }, [onHandedOver]);
  const status = post?.status ?? QUEUED;
  const reel = useReelShare({
    target,
    pickedUri: video.uri,
    keptUri: post?.uri ?? null,
    edit: sent.edit,
    clipMs: video.seconds * 1000,
    bytes,
    generation,
    onOpened: opened,
  });
  const words = useSentWords({
    status,
    percent: post?.percent ?? 0,
    audience,
    wasInInstagram: reel.hasOpened,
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

  const copyCaption = useCallback(async () => {
    await Clipboard.setStringAsync(caption);
    hapticSelection();
    track(SHARED_EVENTS.BetaCaptionCopied, { boardType: boardName, climbUuid: uuid });
    setCaptionCopied(true);
  }, [caption, boardName, uuid]);
  const { open: openLink, sheet, isAdded } = useReelLinkSheet();
  const addLink = useCallback(
    () => openLink({ boardName, climbUuid: uuid, angle }),
    [openLink, boardName, uuid, angle],
  );

  const id = post?.id ?? sent.id;
  const tryAgain = useCallback(() => follow(videoPostActions.tryAgain(id)), [follow, id]);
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
            {sent.still ? <Image source={sent.still} style={styles.still} contentFit="cover" /> : null}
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
        reel={reel}
        caption={caption}
        isCaptionCopied={isCaptionCopied}
        isLinkAdded={isAdded}
        onCopyCaption={copyCaption}
        onAddLink={addLink}
      />
      {sheet}
    </>
  );
}

const styles = StyleSheet.create({ still: { width: '100%', height: '100%' } });
