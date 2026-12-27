import { tickTimeMs } from '@boardsesh/profile-stats';
import { isCropped, LONGEST_MS } from '@boardsesh/video-edit';
import type { Attempt } from '../attempts/types';
import { SAME_DAY_MS, type ClimbLog } from './log-to-post';

/**
 * Why a send can't be posted from its tick alone. `log`: none that is surely the one of this video. `unsure`: the
 * phone or the server couldn't say something that has to be known first.
 */
export type LookReason = 'crop' | 'long' | 'changed' | 'log' | 'unsure';

/** `found` is the log of this video, `none` that there isn't one, and `unsure` that nobody could say. */
export type LogFact = 'found' | 'none' | 'unsure';

export type SendFacts = {
  log: LogFact;
  /** Whether they changed the video in their photos since the app last read it. Null when the phone can't say. */
  isChanged: boolean | null;
};

/** What the video itself needs. The frame of the post is upright, and a crop they saved says which part fills it. */
type Clip = Pick<Attempt, 'width' | 'height' | 'startMs' | 'endMs' | 'crop'>;

/** Everything the climber has to see before this one goes up. Empty for one that is fine as it is. */
export function needsALook(clip: Clip, { log, isChanged }: SendFacts): LookReason[] {
  const needs: Record<LookReason, boolean> = {
    crop: clip.crop === undefined && isCropped({}, clip.width / clip.height),
    long: clip.endMs - clip.startMs > LONGEST_MS,
    changed: isChanged === true,
    log: log === 'none',
    unsure: log === 'unsure' || isChanged === null,
  };
  return (Object.keys(needs) as LookReason[]).filter((reason) => needs[reason]);
}

/**
 * Whether the log that the Post page would open on is good enough without that page. The page also offers the
 * newest log of another day, a try, or one at another angle. Those are guesses that somebody has to see.
 */
export function logFact(
  { tickUuid, recordedAt, angle, isMirror }: Pick<Attempt, 'tickUuid' | 'recordedAt' | 'angle' | 'isMirror'>,
  /** Null for a new log. */
  log: ClimbLog | null,
): LogFact {
  if (!log) {
    return 'none';
  }
  if (tickUuid !== null) {
    return log.uuid === tickUuid ? 'found' : 'none';
  }
  const isOfThatDay = Math.abs(tickTimeMs(log.climbed_at) - recordedAt) <= SAME_DAY_MS;
  const isUpTheSame = log.angle === angle && log.is_mirror === isMirror;
  return isOfThatDay && isUpTheSame && log.is_ascent ? 'found' : 'none';
}
