import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  exportKeyframes,
  exportSegments,
  GHOST_AT_REST,
  ghostAt,
  isTooLongToExport,
  LONGEST_EXPORT_SECONDS,
  SIDES,
  timesAt,
  type ExportSegment,
  type LinedUpMove,
  type LinedUpPair,
  type Side,
} from '../index';

const move = (a: number, b: number, ghost = GHOST_AT_REST): LinedUpMove => ({ id: `${a}`, at: { a, b }, ghost });
const pair = (a: number, b: number, ...moves: LinedUpMove[]): LinedUpPair => ({ seconds: { a, b }, moves });
const exported = (from: LinedUpPair) => exportSegments(buildTimeline(from));

/** The second of a climber's video that shows at a moment of the finished one. */
function shownAt(segments: readonly ExportSegment[], at: number) {
  const segment = segments.filter((each) => each.at <= at).at(-1) ?? segments[0];
  return Math.min(segment.to, segment.from + (segment.from === segment.to ? 0 : at - segment.at));
}

const PAIRS: Record<string, LinedUpPair> = {
  'nothing lined up': pair(12, 20),
  'nothing lined up, as long as each other': pair(12, 12),
  'one move': pair(20, 20, move(5, 7)),
  'a climber who is faster all the way': pair(20, 40, move(4, 8), move(8, 16), move(12, 30)),
  'climbers who take turns to wait': pair(30, 30, move(3, 5), move(10, 8), move(12, 20), move(28, 21)),
  'a move on the first frame': pair(10, 15, move(0, 0), move(5, 9)),
  'a move on the last frame of one': pair(10, 15, move(10, 9)),
  'a move at the very end of both': pair(10, 15, move(4, 4), move(10, 15)),
  'odd fractions': pair(17.0333, 23.9667, move(1 / 3, 2 / 7), move(5.1234, 9.8765), move(11.1, 14.4)),
  'waits too short to show, move after move': pair(
    20,
    20,
    move(1.7823, 1.7831),
    move(2.882, 2.8832),
    move(12.1396, 12.1414),
    move(12.4383, 12.4408),
  ),
  'one that starts long before the other': pair(60, 10, move(50, 1)),
};

describe('exportSegments', () => {
  it('plays both from the start when nothing is lined up, and holds the shorter one at its end', () => {
    expect(exported(pair(12, 20))).toEqual({
      a: [
        { at: 0, seconds: 12, from: 0, to: 12 },
        { at: 12, seconds: 8, from: 12, to: 12 },
      ],
      b: [{ at: 0, seconds: 20, from: 0, to: 20 }],
    });
  });

  it('starts the shorter run-up late, and waits at a move for the slower climber', () => {
    expect(exported(pair(12, 20, move(3, 5), move(6, 15)))).toEqual({
      a: [
        { at: 0, seconds: 2, from: 0, to: 0 },
        { at: 2, seconds: 6, from: 0, to: 6 },
        { at: 8, seconds: 7, from: 6, to: 6 },
        { at: 15, seconds: 6, from: 6, to: 12 },
      ],
      b: [
        { at: 0, seconds: 20, from: 0, to: 20 },
        { at: 20, seconds: 1, from: 20, to: 20 },
      ],
    });
  });

  it('makes one wait of two that touch', () => {
    // `a` ends on the move, so it waits there until `b` is done.
    expect(exported(pair(4, 12, move(2, 2), move(4, 7))).a).toEqual([
      { at: 0, seconds: 4, from: 0, to: 4 },
      { at: 4, seconds: 8, from: 4, to: 4 },
    ]);
  });

  it.each(Object.entries(PAIRS))('fills the whole clock for both, without a gap: %s', (_name, given) => {
    const timeline = buildTimeline(given);
    const segments = exportSegments(timeline);
    for (const side of SIDES) {
      const total = segments[side].reduce((sum, { seconds }) => sum + seconds, 0);
      expect(total).toBeCloseTo(timeline.total, 9);
      expect(segments[side][0].at).toBe(0);
      segments[side].slice(1).forEach(({ at }, index) => {
        const before = segments[side][index];
        expect(before.at + before.seconds).toBeCloseTo(at, 9);
      });
      for (const { from, to, seconds } of segments[side]) {
        expect(seconds).toBeGreaterThan(0);
        // It stands still, or plays at normal speed.
        expect(to === from || Math.abs(to - from - seconds) < 0.002).toBe(true);
        expect(to).toBeLessThanOrEqual(given.seconds[side]);
      }
    }
  });

  it.each(Object.entries(PAIRS))('shows the frames that the screen shows: %s', (_name, given) => {
    const timeline = buildTimeline(given);
    const segments = exportSegments(timeline);
    for (let sample = 0; sample <= 1000; sample += 1) {
      const at = (timeline.total * sample) / 1000;
      const times = timesAt(timeline, at);
      SIDES.forEach((side: Side) => expect(Math.abs(shownAt(segments[side], at) - times[side])).toBeLessThan(0.003));
    }
  });

  it('never goes back in either video', () => {
    for (const given of Object.values(PAIRS)) {
      const segments = exported(given);
      SIDES.forEach((side) =>
        segments[side].slice(1).forEach(({ from }, index) => {
          expect(from).toBeGreaterThanOrEqual(segments[side][index].to - 0.001);
        }),
      );
    }
  });

  it('has nothing for a clock without time on it', () => {
    expect(exported(pair(0, 0))).toEqual({ a: [], b: [] });
  });
});

describe('exportSegments of anything that can be lined up', () => {
  /** The same numbers on every run (mulberry32). */
  function numbers(seed: number) {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
    };
  }

  it('fills the clock for both at normal speed, forwards only, however it was lined up', () => {
    const next = numbers(9361);
    for (let round = 0; round < 3000; round += 1) {
      // From climbers who are exactly as fast as each other to ones who are seconds apart.
      const apart = [0, 0.0005, 0.0015, 0.05, 6][round % 5];
      const reached = { a: next() * 3, b: next() * 3 };
      const moves = Array.from({ length: Math.floor(next() * 16) }, () => {
        const step = 0.15 + next() * 5;
        reached.a += step;
        reached.b += step + next() * apart;
        return move(reached.a, reached.b);
      });
      const timeline = buildTimeline(pair(reached.a + next() * 4, reached.b + next() * 4, ...moves));
      const segments = exportSegments(timeline);
      for (const side of SIDES) {
        let end = 0;
        let last = 0;
        for (const { at, seconds, from, to } of segments[side]) {
          expect(Math.abs(at - end)).toBeLessThan(1e-9);
          expect(seconds).toBeGreaterThan(0);
          expect(from).toBeGreaterThanOrEqual(last);
          // What `composePair` lets through.
          expect(from === to || (to > from && Math.abs(to - from - seconds) <= 0.002)).toBe(true);
          end = at + seconds;
          last = to;
        }
        expect(Math.abs(end - timeline.total)).toBeLessThan(1e-9);
      }
    }
  });
});

describe('isTooLongToExport', () => {
  it('stops at three minutes of the finished video, waits and all', () => {
    expect(LONGEST_EXPORT_SECONDS).toBe(180);
    expect(isTooLongToExport(buildTimeline(pair(180, 20)))).toBe(false);
    expect(isTooLongToExport(buildTimeline(pair(180.1, 20)))).toBe(true);
    // Neither video is that long, but the two take turns to wait.
    expect(isTooLongToExport(buildTimeline(pair(110, 110, move(10, 100))))).toBe(true);
  });
});

describe('exportKeyframes', () => {
  const left = { x: -0.2, y: 0.1, scale: 0.9, turn: 4 };
  const moves = [move(10, 10), move(14, 20, left)];

  it('has one for each move, that the ghost glides between as on screen', () => {
    const timeline = buildTimeline(pair(20, 30, ...moves));
    const keyframes = exportKeyframes(moves, timeline);
    expect(keyframes).toEqual([
      { at: 10, ...GHOST_AT_REST },
      { at: 20, ...left },
    ]);
    const share = 0.3;
    expect(ghostAt(moves, timeline.dots, 13).x).toBeCloseTo(keyframes[1].x * share, 9);
  });

  it('keeps the ghost at rest when nothing is lined up', () => {
    expect(exportKeyframes([], buildTimeline(pair(20, 30)))).toEqual([{ at: 0, ...GHOST_AT_REST }]);
  });
});
