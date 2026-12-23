import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  GHOST_AT_REST,
  openAt,
  SIDES,
  step,
  waitingSide,
  type LinedUpMove,
  type PlaybackState,
} from '../index';
import { FakePair } from './fake-players';

const move = (id: string, a: number, b: number): LinedUpMove => ({ id, at: { a, b }, ghost: GHOST_AT_REST });
const seconds = { a: 16, b: 23 };
const moves = [move('hold', 10, 10), move('top', 14, 20)];
const timeline = buildTimeline({ seconds, moves });

describe('two players', () => {
  it('opens paused, with both sent to the first frame', () => {
    const { state, commands } = openAt(timeline, 0);
    expect(state.phase).toBe('paused');
    expect(commands).toEqual([
      { side: 'a', run: 'seek', to: 0 },
      { side: 'b', run: 'seek', to: 0 },
    ]);
  });

  it('holds the faster climber at the move until the other is there', () => {
    const pair = new FakePair(timeline, { seconds });
    pair.send({ type: 'play' });
    pair.run(15);
    expect(waitingSide(timeline, pair.state)).toBe('a');
    expect(pair.players.a.playing).toBe(false);
    expect(pair.players.a.at).toBeCloseTo(14, 0);
    expect(pair.players.b.playing).toBe(true);
    pair.run(5.5);
    expect(waitingSide(timeline, pair.state)).toBeNull();
    expect(pair.players.a.playing).toBe(true);
  });

  it('meets at every move, however late the players start and report', () => {
    for (const latency of [
      { a: 0, b: 0 },
      { a: 0.25, b: 0.02 },
      { a: 0.01, b: 0.4 },
    ]) {
      const pair = new FakePair(timeline, { seconds, latency });
      const met: Record<'a' | 'b', number>[] = [];
      let leg = 0;
      pair.send({ type: 'play' });
      pair.run(26, () => {
        if (pair.state.leg !== leg) {
          leg = pair.state.leg;
          met.push({ a: pair.players.a.at, b: pair.players.b.at });
        }
      });
      expect(met).toHaveLength(2);
      met.forEach((at, index) => {
        SIDES.forEach((side) => expect(Math.abs(at[side] - moves[index].at[side])).toBeLessThan(0.11));
      });
      expect(pair.state.phase).toBe('ended');
    }
  });

  it('starts the shorter run-up late', () => {
    const late = buildTimeline({ seconds: { a: 10, b: 10 }, moves: [move('start', 2, 6)] });
    const pair = new FakePair(late, { seconds: { a: 10, b: 10 } });
    pair.send({ type: 'play' });
    pair.run(3);
    expect(waitingSide(late, pair.state)).toBe('a');
    expect(pair.players.a.at).toBe(0);
    pair.run(3.2);
    expect(pair.players.a.at).toBeCloseTo(2, 0);
    expect(pair.players.b.at).toBeCloseTo(6, 0);
  });

  it('plays on to the end of the longer video, and plays again from the start', () => {
    const pair = new FakePair(timeline, { seconds });
    pair.send({ type: 'play' });
    pair.run(24);
    expect(pair.state.phase).toBe('ended');
    expect(pair.playhead).toBeCloseTo(timeline.total);
    expect(waitingSide(timeline, pair.state)).toBeNull();
    pair.send({ type: 'play' });
    pair.run(1);
    expect(pair.playhead).toBeCloseTo(1, 0);
    expect(pair.players.a.playing && pair.players.b.playing).toBe(true);
  });

  it('ends when a file runs out before its stated length', () => {
    const short = { a: 16, b: 22.7 };
    const pair = new FakePair(timeline, { seconds: short });
    pair.send({ type: 'play' });
    pair.run(24);
    expect(pair.state.phase).toBe('running');
    pair.send({ type: 'finished', side: 'b' });
    expect(pair.state.phase).toBe('ended');
  });
});

describe('controls', () => {
  it('waits for both seeks before playing on', () => {
    const pair = new FakePair(timeline, { seconds, latency: { a: 0.02, b: 0.4 } });
    pair.send({ type: 'play' });
    pair.run(2);
    pair.log.length = 0;
    pair.send({ type: 'seek', to: 12 });
    expect(pair.log).toEqual([
      { side: 'a', run: 'pause' },
      { side: 'b', run: 'pause' },
      { side: 'a', run: 'seek', to: 12 },
      { side: 'b', run: 'seek', to: 12 },
    ]);
    pair.run(0.2);
    expect(pair.players.a.playing).toBe(false);
    pair.run(1);
    expect(pair.players.a.playing && pair.players.b.playing).toBe(true);
    expect(pair.playhead).toBeGreaterThan(12);
  });

  it('ignores a report from before the seek', () => {
    const opened = openAt(timeline, 0).state;
    const sought = step(timeline, opened, { type: 'seek', to: 18 }).state;
    const stale = step(timeline, sought, { type: 'time', side: 'b', at: 3 });
    expect(stale.state.time.b).toBe(18);
    expect(stale.state.seeking.b).toBe(18);
  });

  it('carries on when a player never reports its seek', () => {
    const opened = openAt(timeline, 0).state;
    const playing = step(timeline, opened, { type: 'play' });
    expect(playing.commands).toEqual([]);
    expect(step(timeline, playing.state, { type: 'seeksDone' }).commands).toEqual([
      { side: 'a', run: 'play', rate: 1 },
      { side: 'b', run: 'play', rate: 1 },
    ]);
  });

  it('sends one seek for each place, not one for each event', () => {
    const pair = new FakePair(timeline, { seconds, latency: { a: 0.5, b: 0.5 } });
    pair.run(1);
    expect(pair.log.filter((command) => command.run === 'seek')).toHaveLength(2);
    pair.send({ type: 'seek', to: 0 });
    pair.run(1);
    expect(pair.log.filter((command) => command.run === 'seek')).toHaveLength(2);
  });

  it('changes speed only for the climber who is moving', () => {
    const pair = new FakePair(timeline, { seconds });
    pair.send({ type: 'play' });
    pair.run(15);
    pair.log.length = 0;
    pair.send({ type: 'rate', rate: 0.25 });
    expect(pair.log).toEqual([{ side: 'b', run: 'play', rate: 0.25 }]);
    pair.send({ type: 'rate', rate: 0.25 });
    expect(pair.log).toHaveLength(1);
  });

  it('stops both on pause, and neither restarts by itself', () => {
    const pair = new FakePair(timeline, { seconds });
    pair.send({ type: 'play' });
    pair.run(3);
    pair.send({ type: 'pause' });
    const stopped = pair.playhead;
    pair.run(2);
    expect(pair.playhead).toBeCloseTo(stopped, 1);
    expect(pair.players.a.playing || pair.players.b.playing).toBe(false);
  });

  it('sends a player back when a late report let it run past the move', () => {
    const pair = new FakePair(timeline, { seconds, reportEvery: 0.6 });
    pair.send({ type: 'play' });
    pair.run(16);
    expect(waitingSide(timeline, pair.state)).toBe('a');
    expect(pair.players.a.at).toBeCloseTo(14);
  });
});

describe('looping', () => {
  it('repeats the stretch and keeps the climbers in step', () => {
    const pair = new FakePair(timeline, { seconds, latency: { a: 0.1, b: 0.05 } });
    pair.send({ type: 'loop', loop: [10, 20] });
    expect(pair.playhead).toBe(10);
    pair.send({ type: 'play' });
    let highest = 0;
    pair.run(32, () => {
      highest = Math.max(highest, pair.playhead);
    });
    expect(pair.state.phase).toBe('running');
    expect(highest).toBeLessThan(20.11);
    const backToStart = pair.log.filter((command) => command.run === 'seek' && command.to === 10);
    expect(backToStart.length).toBeGreaterThanOrEqual(6);
  });

  it('can end in the middle of a stretch', () => {
    const pair = new FakePair(timeline, { seconds });
    pair.send({ type: 'loop', loop: [11, 13] });
    pair.send({ type: 'play' });
    pair.run(9, () => expect(pair.playhead).toBeLessThan(13.11));
    expect(pair.state.phase).toBe('running');
  });

  it('keeps the playhead inside the loop until it is switched off', () => {
    const pair = new FakePair(timeline, { seconds });
    pair.send({ type: 'loop', loop: [10, 20] });
    pair.send({ type: 'seek', to: 2 });
    expect(pair.playhead).toBe(10);
    pair.send({ type: 'loop', loop: null });
    pair.send({ type: 'seek', to: 2 });
    expect(pair.playhead).toBe(2);
  });
});

describe('any order of taps', () => {
  /** Small repeatable generator, so a failure can be replayed from its seed. */
  function generator(seed: number) {
    let value = seed;
    return () => {
      value = (value * 48271) % 2147483647;
      return value / 2147483647;
    };
  }

  it('never plays past a move alone, and always finishes', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const random = generator(seed);
      const latency = { a: random() * 0.3, b: random() * 0.3 };
      const pair = new FakePair(timeline, { seconds, latency, reportEvery: 0.03 + random() * 0.05 });
      const together = (state: PlaybackState) => {
        const leg = timeline.legs[state.leg];
        SIDES.forEach((side) => {
          expect(state.time[side], `seed ${seed}`).toBeLessThan(leg.to[side] + 0.2);
          expect(state.time[side], `seed ${seed}`).toBeGreaterThanOrEqual(leg.from[side] - 0.001);
        });
      };
      for (let tap = 0; tap < 12; tap += 1) {
        const choice = random();
        if (choice < 0.35) {
          pair.send({ type: 'play' });
        } else if (choice < 0.5) {
          pair.send({ type: 'pause' });
        } else if (choice < 0.8) {
          pair.send({ type: 'seek', to: random() * timeline.total });
        } else {
          pair.send({ type: 'rate', rate: [0.25, 0.5, 1, 2][Math.floor(random() * 4)] });
        }
        pair.run(random() * 3, () => together(pair.state));
      }
      pair.send({ type: 'rate', rate: 2 });
      pair.send({ type: 'play' });
      pair.run(20);
      expect(pair.state.phase, `seed ${seed}`).toBe('ended');
    }
  });
});
