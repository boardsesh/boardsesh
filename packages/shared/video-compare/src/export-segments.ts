// A comparison as a finished video: what each climber's video does from the first frame to the last, for a
// phone that writes both into one file. The same clock as on screen (`timesAt`), at normal speed.

import { ghostAt } from './moves';
import { INSTANT, type Leg, type Timeline } from './timeline';
import { SIDES, type GhostPlacement, type LinedUpMove, type Side } from './types';

/** The longest video that a comparison can become. */
export const LONGEST_EXPORT_SECONDS = 180;

/**
 * One stretch of one climber's video. `from` and `to` are seconds into that video, `at` and `seconds` are on the
 * clock of the finished one. With `from === to` that frame stands still. Otherwise it plays at normal speed.
 */
export type ExportSegment = { at: number; seconds: number; from: number; to: number };

/** Where the ghost is at a moment of the finished video. It glides from one of these to the next. */
export type ExportKeyframe = GhostPlacement & { at: number };

const isHold = ({ from, to }: ExportSegment) => from === to;
const isSameFrame = (one: number, another: number) => Math.abs(one - another) < INSTANT;

/** What a climber does in one leg: waits to start, climbs, and waits for the other. Any of them can last no time at all. */
function partsOf(leg: Leg, side: Side): ExportSegment[] {
  const [from, to, delay] = [leg.from[side], leg.to[side], leg.delay[side]];
  const climbs = Math.max(0, to - from);
  const starts = leg.start + delay;
  return [
    { at: leg.start, seconds: delay, from, to: from },
    { at: starts, seconds: climbs, from, to },
    { at: starts + climbs, seconds: leg.length - delay - climbs, from: to, to },
  ];
}

/**
 * One stretch where nothing changes at the seam: two waits on one frame, or climbing on past a move. Waits too short to
 * show are left out before this. Climbing on past many of those would get later and later than the clock, so a new
 * stretch starts as soon as they add up to something.
 */
function joined(before: ExportSegment, next: ExportSegment): ExportSegment | null {
  const isOnTime = isHold(before) || isSameFrame(next.at - before.at, next.from - before.from);
  return isHold(before) === isHold(next) && isSameFrame(before.to, next.from) && isOnTime
    ? { ...before, seconds: before.seconds + next.seconds, to: isHold(before) ? before.to : next.to }
    : null;
}

function segmentsOf(timeline: Timeline, side: Side): ExportSegment[] {
  const segments = timeline.legs
    .flatMap((leg) => partsOf(leg, side))
    .filter(({ seconds }) => seconds >= INSTANT)
    .reduce<ExportSegment[]>((done, next) => {
      const last = done.at(-1);
      const both = last && joined(last, next);
      return both ? [...done.slice(0, -1), both] : [...done, next];
    }, []);
  // Each one lasts until the next begins and the last one up to the end, so nothing is left between them and both
  // climbers' add up to the same, whatever was rounded or left out on the way.
  return segments.map((segment, index) => {
    const at = index === 0 ? 0 : segment.at;
    return { ...segment, at, seconds: (segments[index + 1]?.at ?? timeline.total) - at };
  });
}

/** Both climbers from the first frame to the last. The seconds of either add up to `timeline.total`. */
export function exportSegments(timeline: Timeline): Record<Side, ExportSegment[]> {
  const [a, b] = SIDES.map((side) => segmentsOf(timeline, side));
  return { a, b };
}

/** Longer than a comparison may become. Never cut short: the end of a climb is what people wait for. */
export const isTooLongToExport = ({ total }: Timeline): boolean => total > LONGEST_EXPORT_SECONDS + INSTANT;

/** Where the ghost is, one for each lined-up move. It stays put before the first and after the last. */
export function exportKeyframes(moves: readonly LinedUpMove[], { dots }: Timeline): ExportKeyframe[] {
  return dots.length === 0
    ? [{ at: 0, ...ghostAt(moves, dots, 0) }]
    : dots.map((at) => ({ at, ...ghostAt(moves, dots, at) }));
}
