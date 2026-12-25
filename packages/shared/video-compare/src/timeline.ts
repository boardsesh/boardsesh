import { SIDES, type LinedUpPair, type Side, type SideTimes } from './types';

/** Differences below this are floating-point noise, not footage. */
export const INSTANT = 0.001;

/**
 * A stretch between two lined-up moves. It lasts as long as the slower climber
 * takes; the faster one waits at the end. `delay` is only used before the first
 * move, where the shorter run-up starts late so both arrive together.
 */
export type Leg = {
  kind: 'runUp' | 'between' | 'afterLast';
  start: number;
  length: number;
  from: SideTimes;
  to: SideTimes;
  delay: SideTimes;
  /** The climber on screen for the whole leg, so their video tells the time. */
  leader: Side;
};

/** Both videos on one clock. `dots` are the lined-up moves on that clock. */
export type Timeline = { total: number; legs: readonly Leg[]; dots: readonly number[] };

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function otherSide(side: Side): Side {
  return side === 'a' ? 'b' : 'a';
}

export function buildTimeline({ seconds, moves }: LinedUpPair): Timeline {
  const legs: Leg[] = [];
  const dots: number[] = [];
  let clock = 0;
  const add = (kind: Leg['kind'], from: SideTimes, to: SideTimes) => {
    const lengths = { a: Math.max(0, to.a - from.a), b: Math.max(0, to.b - from.b) };
    const length = Math.max(lengths.a, lengths.b);
    if (length < INSTANT) {
      return;
    }
    const delay = kind === 'runUp' ? { a: length - lengths.a, b: length - lengths.b } : { a: 0, b: 0 };
    legs.push({ kind, start: clock, length, from, to, delay, leader: lengths.b > lengths.a ? 'b' : 'a' });
    clock += length;
  };

  let reached: SideTimes = { a: 0, b: 0 };
  moves.forEach((move, index) => {
    add(index === 0 ? 'runUp' : 'between', reached, move.at);
    dots.push(clock);
    reached = move.at;
  });
  add('afterLast', reached, { a: Math.max(reached.a, seconds.a), b: Math.max(reached.b, seconds.b) });
  return { total: clock, legs, dots };
}

/**
 * A clock for a few seconds on either side of a match, as far as both videos
 * have them. It is one leg, so nobody stops at the match to wait for the other.
 */
export function buildAround(seconds: SideTimes, at: SideTimes, around: number): Timeline {
  const before = clamp(Math.min(at.a, at.b), 0, around);
  const after = clamp(Math.min(seconds.a - at.a, seconds.b - at.b), 0, around);
  const leg: Leg = {
    kind: 'between',
    start: 0,
    length: before + after,
    from: { a: at.a - before, b: at.b - before },
    to: { a: at.a + after, b: at.b + after },
    delay: { a: 0, b: 0 },
    leader: 'a',
  };
  return { total: leg.length, legs: [leg], dots: [before] };
}

/** The leg playing at a moment. On a boundary that is the later one. */
export function legAt(timeline: Timeline, playhead: number): number {
  const next = timeline.legs.findIndex((leg) => leg.start > playhead + INSTANT);
  return (next === -1 ? timeline.legs.length : next) - 1;
}

export function timesInLeg(leg: Leg, playhead: number): SideTimes {
  const into = (side: Side) =>
    clamp(leg.from[side] + playhead - leg.start - leg.delay[side], leg.from[side], leg.to[side]);
  return { a: into('a'), b: into('b') };
}

/** Where each video stands at a moment on the shared clock. */
export function timesAt(timeline: Timeline, playhead: number): SideTimes {
  const leg = timeline.legs[Math.max(0, legAt(timeline, playhead))];
  return leg ? timesInLeg(leg, playhead) : { a: 0, b: 0 };
}

/** The shared clock, read from the leading video. */
export function playheadInLeg(leg: Leg, times: SideTimes): number {
  return leg.start + clamp(times[leg.leader] - leg.from[leg.leader], 0, leg.length);
}

/** The leg in which one video reaches a frame. */
function legOf(timeline: Timeline, side: Side, at: number): Leg | undefined {
  return timeline.legs.find((leg) => at < leg.to[side] - INSTANT) ?? timeline.legs.at(-1);
}

/** When the shared clock shows a frame of one video: the way back from `timesAt`. */
export function playheadFor(timeline: Timeline, side: Side, at: number): number {
  const leg = legOf(timeline, side, at);
  return leg ? leg.start + clamp(leg.delay[side] + at - leg.from[side], leg.delay[side], leg.length) : 0;
}

/**
 * The shared clock for two videos that were each moved on their own. A climber
 * who waits at a move is at the end of one stretch and the start of the next,
 * so it is the earlier stretch, timed by whoever is still climbing in it.
 */
export function playheadForBoth(timeline: Timeline, times: SideTimes): number {
  const legs = SIDES.map((side) => legOf(timeline, side, times[side])).filter((leg) => leg !== undefined);
  const leg = legs.sort((left, right) => left.start - right.start).at(0);
  return leg ? playheadInLeg(leg, times) : 0;
}

/**
 * The same point of the climb in the other video, for showing one climber at a
 * time. Between two moves it is the same share of the way there. Outside them
 * there is nothing to measure against, so it is the same number of seconds from
 * the nearest move.
 */
export function matchingTime(timeline: Timeline, side: Side, at: number): number {
  const other = otherSide(side);
  const leg = legOf(timeline, side, at);
  if (!leg) {
    return 0;
  }
  const [from, to] = [leg.from[other], leg.to[other]];
  if (leg.kind === 'runUp') {
    return clamp(to - (leg.to[side] - at), from, to);
  }
  if (leg.kind === 'afterLast') {
    return clamp(from + (at - leg.from[side]), from, to);
  }
  const share = clamp((at - leg.from[side]) / (leg.to[side] - leg.from[side]), 0, 1);
  return from + share * (to - from);
}

/**
 * Where both climbers most likely are on the same move, at a moment on the
 * shared clock. Unlike `timesAt`, nobody waits at a move: between two of them
 * the faster climber is the same share of the way there.
 */
export function guessAt(timeline: Timeline, playhead: number): SideTimes {
  const leg = timeline.legs[Math.max(0, legAt(timeline, playhead))];
  const times = timesAt(timeline, playhead);
  if (!leg) {
    return times;
  }
  const { leader } = leg;
  return { ...times, [otherSide(leader)]: matchingTime(timeline, leader, times[leader]) };
}

/** Two dots around the playhead to loop between, or a few seconds when there are none. */
export function loopAround(timeline: Timeline, playhead: number, fallbackSeconds = 3): [number, number] | null {
  if (timeline.total < INSTANT) {
    return null;
  }
  const nextDot = timeline.dots.findIndex((dot) => dot > playhead + INSTANT);
  if (nextDot > 0) {
    return [timeline.dots[nextDot - 1], timeline.dots[nextDot]];
  }
  const length = Math.min(fallbackSeconds, timeline.total);
  const from = clamp(playhead - length / 2, 0, timeline.total - length);
  return [from, from + length];
}

export function everySide(test: (side: Side) => boolean): boolean {
  return SIDES.every(test);
}
