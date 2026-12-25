import { useState, type RefObject } from 'react';
import { FeedPage, type PageParts } from './FeedPage';
import { useIdlePlayback } from './use-idle-playback';
import type { ReadPlace } from './WatchPlayer';
import type { StageNotice } from './WatchStage';

type IdlePlayerProps = {
  page: PageParts;
  notice: StageNotice | null;
  seconds: number;
  place: RefObject<ReadPlace>;
  /** False when no video is going to come. */
  hasControls: boolean;
};

/** The page without a video in it: on its way, not to be had, or stopped under another screen. */
export function IdlePlayer({ page, notice, seconds, place, hasControls }: IdlePlayerProps) {
  const [{ opening }] = useState(() => place.current());
  const playback = useIdlePlayback(seconds, opening);
  return <FeedPage {...page} notice={notice} playback={playback} hasControls={hasControls} />;
}
