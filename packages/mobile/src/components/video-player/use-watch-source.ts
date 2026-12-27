import { useCallback, useEffect, useMemo, useState } from 'react';
import type { VideoSource } from 'expo-video';
import { isOnServer, type ShownVideo } from '../../lib/climb-videos/shown-video';
import type { KeptPart } from '../video-compare/use-one-player';
import { useVideoLinks, type AskForLinks } from './use-video-links';

/** What the player gets. */
export type Watchable = {
  /** Another one is another player. */
  key: string;
  source: VideoSource;
  /** How long the whole file is, until the player knows better. */
  seconds: number;
  /** The part of the file on this phone that the climber kept. */
  kept: KeptPart | null;
  onBroke: (hadPlayed: boolean) => void;
};

export type WatchSource =
  | { kind: 'ready'; watchable: Watchable }
  | { kind: 'asking' }
  | { kind: 'gone' }
  | { kind: 'failed'; tryAgain: () => void }
  /** Their own, on its way from another phone: this one has nothing to play. */
  | { kind: 'nothing' };

/** Whether there is anything to hear. One that was posted without its sound still has it in the file. */
export const hasSound = ({ post, hasAudio }: Pick<ShownVideo, 'post' | 'hasAudio'>): boolean =>
  post ? !post.edit.muted : hasAudio !== false;

type LocalFile = 'plays' | 'broke' | 'unused';

/**
 * Where a video plays from. The climber's own comes from this phone until it is live, and stays there
 * for as long as they are watching it. The rest streams, also one that was taken down: its own climber can
 * still see what it is about. While it is not wanted there are no links, and nobody asks for any.
 */
export function useWatchSource(video: ShownVideo, isWanted: boolean, askForLinks: AskForLinks): WatchSource {
  const { id, post, seconds } = video;
  const canStream = isOnServer(video);
  const [local, setLocal] = useState<LocalFile>(post?.uri && !canStream ? 'plays' : 'unused');
  const [tries, setTries] = useState(0);
  // The queue clears the file a while after the video went live. Then the server has it.
  const isLocal = !!post?.uri && (local === 'plays' || (local === 'broke' && !canStream));
  const { links, serial, problem, onBroke, tryAgain } = useVideoLinks(
    id,
    isWanted && canStream && !isLocal,
    askForLinks,
  );

  const breakLocal = useCallback(() => setLocal('broke'), []);
  const retryLocal = useCallback(() => {
    setLocal('plays');
    setTries((count) => count + 1);
  }, []);

  useEffect(() => {
    // Whoever comes back to it starts over. It may not have played because it had to share the phone.
    if (!isWanted && !canStream) {
      setLocal((last) => (last === 'broke' ? 'plays' : last));
    }
  }, [isWanted, canStream]);

  const { uri, edit, clipMs } = post ?? {};
  const startMs = edit?.trim.startMs ?? 0;
  const endMs = edit?.trim.endMs ?? 0;
  const watchable = useMemo<Watchable | null>(() => {
    if (isLocal && uri !== undefined) {
      return {
        key: `phone-${tries}`,
        source: uri,
        seconds: (clipMs ?? 0) / 1000,
        kept: { start: startMs / 1000, end: endMs / 1000 },
        onBroke: breakLocal,
      };
    }
    return links
      ? {
          key: `links-${serial}`,
          // Never in a cache on the disk: it is somebody's video, and it can be deleted any moment.
          source: { uri: links.hlsUrl, contentType: 'hls', useCaching: false },
          seconds: seconds ?? 0,
          kept: null,
          onBroke,
        }
      : null;
  }, [isLocal, uri, clipMs, startMs, endMs, tries, breakLocal, links, serial, seconds, onBroke]);

  if (isLocal) {
    return local === 'broke' || !watchable ? { kind: 'failed', tryAgain: retryLocal } : { kind: 'ready', watchable };
  }
  if (!canStream) {
    return { kind: 'nothing' };
  }
  if (problem === 'gone') {
    return { kind: 'gone' };
  }
  if (problem === 'failed') {
    return { kind: 'failed', tryAgain };
  }
  return watchable ? { kind: 'ready', watchable } : { kind: 'asking' };
}
