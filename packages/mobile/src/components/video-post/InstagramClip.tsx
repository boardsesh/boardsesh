import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { VideoLayout, VideoTrim } from '@boardsesh/video-edit';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import type { InstagramSource } from '../video-editor/instagram-source';
import InstagramScreen from '../video-editor/InstagramScreen';
import { dropVideoDraft, type ClipDraft } from './open-post-video';
import { OpeningClip } from './OpeningClip';
import { useOpenedSend, type OpenedSend } from './use-opened-send';

type InstagramClipProps = { id: string; clip: ClipDraft['instagram']; onClose: () => void };

/** A private video on its way to Instagram, a send or an attempt. Boardsesh doesn't get it. */
export default function InstagramClip({ id, clip: { archive, attempt }, onClose }: InstagramClipProps) {
  const now = useArchive();
  const isTheirs = now?.owner === archive.owner && archive.current();
  useEffect(() => {
    if (!isTheirs) {
      onClose();
    }
  }, [isTheirs, onClose]);
  useEffect(() => () => dropVideoDraft(id), [id]);
  // What was filmed here is still a file, and it stays one while it is being cut.
  useLayoutEffect(() => archive.films.hold(), [archive]);
  return isTheirs ? <OpenClip archive={archive} attempt={attempt} onClose={onClose} /> : null;
}

const nothing = () => {};

/** The middle of the trim is the picture of a video, here and in the library. */
const trimmed = ({ startMs, endMs }: VideoTrim) => ({ startMs, endMs, coverMs: Math.round((startMs + endMs) / 2) });

function cropped(layout: VideoLayout | null) {
  if (layout === null) {
    return { crop: undefined };
  }
  const { fit, ...crop } = layout;
  // All of it, with bars, is only for Instagram.
  return fit === 'fill' ? { crop } : {};
}

function sourceOf(archive: Archive, { attempt, draft }: OpenedSend): InstagramSource {
  const { target, video, bytes, archive: lent } = draft;
  const isSame = lent.linked?.isSame;
  const keep = async ({ trim, layout }: Parameters<NonNullable<InstagramSource['onTrimCrop']>>[0]) => {
    const patch = { ...(trim && trimmed(trim)), ...(layout !== undefined && cropped(layout)) };
    // Both were picked on this video. After an edit in their photos they say nothing.
    if (Object.keys(patch).length > 0 && (!isSame || (await isSame()))) {
      await archive.update(attempt.id, patch);
    }
  };
  return {
    target,
    uri: video.uri,
    width: video.width,
    height: video.height,
    clipMs: video.seconds * 1000,
    bytes,
    edit: lent.edit,
    isLent: true,
    isSame,
    isSend: attempt.outcome === 'send',
    isPosted: false,
    onTrimCrop: (changed) => void keep(changed).catch(nothing),
    onOpened: nothing,
    release: nothing,
  };
}

type OpenClipProps = { archive: Archive; attempt: Attempt; onClose: () => void };

function OpenClip({ archive, attempt, onClose }: OpenClipProps) {
  const [generation] = useState(captureAuthCredentialGeneration);
  const { opened, ...opening } = useOpenedSend(archive, attempt);
  const source = useMemo(() => opened && sourceOf(archive, opened), [archive, opened]);
  return source ? (
    <InstagramScreen source={source} generation={generation} onClose={onClose} />
  ) : (
    <OpeningClip bar={{ title: 'Instagram', leading: { kind: 'cancel', onPress: onClose } }} opening={opening} />
  );
}
