import { useEffect, useMemo, useState } from 'react';
import type { VideoPlayer } from 'expo-video';
import type { VideoTrim } from '@boardsesh/video-edit';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { checkSavedTitle, postTitleReader, readPostTitle, titleWindowEnd } from '../../lib/video-post/read-post-title';

const SETTLE_MS = 300;
const BATCH_BUDGET_MS = 2000;

type Preview = {
  player: VideoPlayer;
  uri: string;
  ready: boolean;
  name: string;
  trim: VideoTrim;
  /** The trim in which a batch check already found a title. */
  captionedTrim?: VideoTrim;
};

/** Dismiss for this recording and climb. A seek or a late read must not bring it back. */
export function usePostTitle({ player, uri, ready, name, trim, captionedTrim }: Preview) {
  const source = useMemo(() => ({ player, uri, name }), [player, uri, name]);
  const { startMs } = trim;
  const endMs = titleWindowEnd(trim);
  const interval = useMemo(() => ({ source, startMs, endMs }), [source, startMs, endMs]);
  const [dismissed, dismiss] = useState<typeof source>();
  const [found, setFound] = useState<typeof interval>();
  const known = captionedTrim?.startMs === startMs && titleWindowEnd(captionedTrim) === endMs;
  const visible = dismissed !== source && (known || found === interval);
  useEffect(() => {
    if (!ready || visible || dismissed === source) {
      return;
    }
    const inspect = postTitleReader(name);
    if (!inspect) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const check = async () => {
      const { localVideo } = await import('../../lib/climb-videos/local-video');
      if (
        !signal.aborted &&
        localVideo(uri) &&
        (await readPostTitle(player, interval, inspect, signal)) &&
        !signal.aborted
      ) {
        setFound(interval);
      }
    };
    const timer = setTimeout(() => void check().catch(() => {}), SETTLE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ready, visible, dismissed, source, name, player, interval, uri]);
  return visible ? () => dismiss(source) : undefined;
}

/** Best effort for the automatic batch shortcut. Never fetch a video or
 * hold up the log and board checks if text recognition is unavailable. */
export function useSavedTitle(archive: Archive, clip: Attempt, needed: boolean) {
  const inspect = useMemo(() => (needed && clip.local ? postTitleReader(clip.climbName) : null), [needed, clip]);
  const [seen, setSeen] = useState<boolean>();
  useEffect(() => {
    if (!inspect) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setSeen(false);
    }, BATCH_BUDGET_MS);
    void checkSavedTitle(archive, clip, inspect, controller.signal).then((answer) => {
      clearTimeout(timer);
      if (!controller.signal.aborted) {
        setSeen(answer);
      }
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [archive, clip, inspect]);
  return inspect ? seen : false;
}
