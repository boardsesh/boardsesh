import { tickTimeMs } from '@boardsesh/profile-stats';
import { isCropped, LONGEST_MS } from '@boardsesh/video-edit';
import type { LogToPost } from '../../components/video-post/use-log-to-post';
import type { PlaceToPost } from '../../components/video-post/use-place-to-post';
import type { Attempt } from '../attempts/types';
import { SAME_DAY_MS, type ClimbLog } from './log-to-post';

/**
 * Why a send can't be posted from its tick alone. `log`: none that is surely the one of this video. `unsure`: the
 * phone or the server couldn't say something that has to be known first.
 */
export type LookReason = 'finish' | 'crop' | 'long' | 'changed' | 'log' | 'unsure';

/** `found` is the log of this video, `none` that there isn't one, and `unsure` that nobody could say. */
export type LogFact = 'found' | 'none' | 'unsure';

export type SendFacts = {
  log: LogFact;
  /** Whether they changed the video in their photos since the app last read it. Null when the phone can't say. */
  isChanged: boolean | null;
};

/** What the video itself needs. The frame of the post is upright, and a crop they saved says which part fills it. */
type Clip = Pick<
  Attempt,
  'width' | 'height' | 'startMs' | 'endMs' | 'crop' | 'isResetByEdit' | 'checkFinishBeforePost'
>;

/** Without the phone and log checks, give just the reasons known from the saved video. */
export function needsALook(clip: Clip, facts?: SendFacts): LookReason[] {
  const needs: Record<LookReason, boolean> = {
    finish: clip.checkFinishBeforePost === true,
    crop: clip.crop === undefined && isCropped({}, clip.width / clip.height),
    long: clip.endMs - clip.startMs > LONGEST_MS,
    changed: facts?.isChanged === true || clip.isResetByEdit === true,
    log: facts?.log === 'none',
    unsure: facts?.log === 'unsure' || facts?.isChanged === null,
  };
  return (Object.keys(needs) as LookReason[]).filter((reason) => needs[reason]);
}

type Filed = Pick<Attempt, 'tickUuid' | 'recordedAt' | 'undated' | 'angle' | 'isMirror'>;

/** A log can be there twice, from the phone and from the server. */
const othersThan = (log: ClimbLog, logs: readonly ClimbLog[]) => logs.filter(({ uuid }) => uuid !== log.uuid);

/**
 * Whether the log that the Post page would open on is good enough without that page. The page also offers the
 * newest log of another day, a try, or one at another angle. Those are guesses that somebody has to see, and so is
 * one of two that fit.
 */
export function logFact(
  { tickUuid, recordedAt, undated, angle, isMirror }: Filed,
  /** Null for a new log. */
  log: ClimbLog | null,
  /** All of theirs on this climb. */
  logs: readonly ClimbLog[],
): LogFact {
  if (!log) {
    return 'none';
  }
  if (tickUuid !== null) {
    return log.uuid === tickUuid ? 'found' : 'none';
  }
  // No day to go by, so any log is a guess.
  if (undated) {
    return 'none';
  }
  const fits = (one: ClimbLog) => {
    const isOfThatDay = Math.abs(tickTimeMs(one.climbed_at) - recordedAt) <= SAME_DAY_MS;
    const isUpTheSame = one.angle === angle && one.is_mirror === isMirror;
    return isOfThatDay && isUpTheSame && one.is_ascent;
  };
  return fits(log) && !othersThan(log, logs).some(fits) ? 'found' : 'none';
}

/** What is known so far about the log and the board of a send. */
export type PlaceSoFar = Pick<PlaceToPost, 'board' | 'boardList' | 'isReady' | 'problem'> & {
  log: Pick<LogToPost, 'on' | 'isWaiting' | 'audience'> & { choices: Pick<LogToPost['choices'], 'list' | 'logs'> };
};

/** Whether the log and the board can go up without somebody seeing them. Null while an answer is on its way. */
export function logOf(clip: Filed, { log, board, boardList, isReady, problem }: PlaceSoFar): LogFact | null {
  const { list, logs } = log.choices;
  if (list === 'failed' || boardList === 'failed') {
    return 'unsure';
  }
  if (list === 'loading') {
    return null;
  }
  const { on } = log;
  if (on.kind !== 'log') {
    return on.kind === 'new' || on.kind === 'which' ? logFact(clip, null, logs) : 'unsure';
  }
  const fact = logFact(clip, on.log, logs);
  if (fact === 'none') {
    return fact;
  }
  // The server is still asked who can see the log, or whether it is there at all.
  if (log.isWaiting || log.audience === 'unknown' || boardList === 'loading') {
    return null;
  }
  // The server names the board of their newest log of this climb. For an older one, or one of two that were logged
  // at the same moment, that is a guess.
  const loggedAt = tickTimeMs(on.log.climbed_at);
  const isNewest = othersThan(on.log, logs).every(({ climbed_at }) => tickTimeMs(climbed_at) < loggedAt);
  const isBoardSure = board === null || isNewest;
  return isReady && problem === null && isBoardSure ? fact : 'unsure';
}
