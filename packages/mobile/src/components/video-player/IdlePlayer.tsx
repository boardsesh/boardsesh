import { useState, type ReactNode, type RefObject } from 'react';
import { CompareControls } from '../video-compare/CompareControls';
import type { TransportSound } from '../video-compare/CompareTransport';
import { useIdlePlayback } from './use-idle-playback';
import type { ReadPlace } from './WatchPlayer';
import { WatchStage, type StageNotice, type WatchStill } from './WatchStage';

type IdlePlayerProps = {
  label: string;
  still: WatchStill | null;
  notice: StageNotice | null;
  /** The row between the video and its controls. */
  children: ReactNode;
  seconds: number;
  sound: TransportSound | null;
  place: RefObject<ReadPlace>;
  /** False when no video is going to come. */
  hasControls: boolean;
};

/** The player without a video in it: on its way, not to be had, or stopped under another screen. */
export function IdlePlayer({ label, still, notice, children, seconds, sound, place, hasControls }: IdlePlayerProps) {
  const [{ opening }] = useState(() => place.current());
  const playback = useIdlePlayback(seconds, opening);
  return (
    <>
      <WatchStage label={label} still={still} notice={notice} />
      {children}
      {hasControls ? <CompareControls {...playback} sound={sound} /> : null}
    </>
  );
}
