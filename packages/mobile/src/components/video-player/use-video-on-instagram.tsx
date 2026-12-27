import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { defaultEdit, DRAWN_FRAME } from '@boardsesh/video-edit';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { GetVideo } from '../climb-videos/use-get-video';
import type { InstagramSource } from '../video-editor/instagram-source';
import type { VideoPostTarget } from '../video-post/video-post-target';
import { hasSound } from './use-watch-source';
import { useOneAfterAnother } from './VideoPage';

const InstagramScreen = lazy(() => import('../video-editor/InstagramScreen'));

type OnInstagram = {
  target: VideoPostTarget;
  generation: number;
  get: GetVideo['get'];
  /** No other page has a player. */
  isAlone: boolean;
};

const nothing = () => {};

/**
 * One of the climber's own videos on its way to Instagram: the copy on this phone, or else a download that goes when
 * this does.
 */
export function useVideoOnInstagram(video: ShownVideo, { target, generation, get, isAlone }: OnInstagram) {
  const { id, stage, post, seconds, size } = video;
  const isLive = stage.kind === 'live';
  const [source, setSource] = useState<InstagramSource | null>(null);
  useEffect(() => () => source?.release(), [source]);

  const isSilent = !hasSound(video);
  const share = useCallback(() => {
    const own = {
      target,
      // Everything on Boardsesh has this shape.
      ...(size ?? DRAWN_FRAME),
      isSend: true,
      isPosted: true,
    };
    if (post && !isLive) {
      const { uri, edit, clipMs, bytes } = post;
      setSource({ ...own, uri, edit, clipMs, bytes, isLent: true, onOpened: nothing, release: nothing });
      return;
    }
    const clipMs = (seconds ?? 0) * 1000;
    const edit = { ...defaultEdit(clipMs), muted: isSilent };
    void get(id, async ({ uri, bytes, release }) => {
      let isAtInstagram = false;
      const onOpened = () => {
        isAtInstagram = true;
      };
      setSource({ ...own, uri, edit, clipMs, bytes, isLent: false, onOpened, release: () => release(isAtInstagram) });
    });
  }, [post, isLive, seconds, size, isSilent, target, get, id]);
  const close = useCallback(() => setSource(null), []);
  // It has a player of its own, and gets it once this page and the next have let go of theirs.
  const mayOpen = useOneAfterAnother(source && 'instagram', isAlone) !== null;
  const page: ReactNode =
    source && mayOpen ? (
      <Suspense fallback={null}>
        <InstagramScreen source={source} generation={generation} onClose={close} />
      </Suspense>
    ) : null;
  /** `isSharing` comes before the page: whatever plays has to stop first. */
  return { share, page, isSharing: source !== null };
}
