import { everySide, INSTANT, legAt, otherSide, playheadInLeg, timesInLeg, type Leg, type Timeline } from './timeline';
import { SIDES, type Side, type SideTimes } from './types';

/** Players report the end of a file up to a couple of frames early. */
const END_SLACK = 0.08;
/** A player this far past its move goes back, so one late report can't put the climbers out of step. */
const OVERSHOOT = 0.12;
/** After a seek, reports further away than this are left over from before it. */
const SEEK_REACH = 0.3;

export type PlaybackState = {
  phase: 'paused' | 'running' | 'ended';
  leg: number;
  rate: number;
  time: SideTimes;
  /** Which players have been told to play. */
  going: Record<Side, boolean>;
  /** Where each player was sent, until it reports from there. */
  seeking: Record<Side, number | null>;
  loop: readonly [number, number] | null;
};

export type PlaybackEvent =
  | { type: 'time'; side: Side; at: number }
  | { type: 'finished'; side: Side }
  /** A seek has had long enough. Some players stay silent when they land where they already were. */
  | { type: 'seeksDone' }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; to: number }
  | { type: 'rate'; rate: number }
  | { type: 'loop'; loop: readonly [number, number] | null };

/** `play` carries the speed, and is sent again when only the speed changes. */
export type PlayerCommand =
  | { side: Side; run: 'pause' }
  | { side: Side; run: 'seek'; to: number }
  | { side: Side; run: 'play'; rate: number };

export type PlaybackStep = { state: PlaybackState; commands: PlayerCommand[] };

const clampTo = (value: number, [low, high]: readonly [number, number]) => Math.min(high, Math.max(low, value));

/** Paused at a moment, with the seeks that put both players there. */
export function openAt(timeline: Timeline, playhead: number, rate = 1): PlaybackStep {
  const unknown: PlaybackState = {
    phase: 'paused',
    leg: 0,
    rate,
    time: { a: Number.NaN, b: Number.NaN },
    going: { a: false, b: false },
    seeking: { a: null, b: null },
    loop: null,
  };
  return finish(timeline, unknown, jump(timeline, unknown, playhead));
}

export function playheadOf(timeline: Timeline, state: PlaybackState): number {
  const leg = timeline.legs[state.leg];
  return leg ? playheadInLeg(leg, state.time) : 0;
}

/** The climber standing still while the other catches up. */
export function waitingSide(timeline: Timeline, state: PlaybackState): Side | null {
  const leg = timeline.legs[state.leg];
  if (!leg || leg.kind === 'afterLast') {
    return null;
  }
  const playhead = playheadInLeg(leg, state.time);
  const stands = (side: Side) =>
    leg.kind === 'runUp'
      ? playhead < leg.start + leg.delay[side] - INSTANT
      : state.time[side] >= leg.to[side] - INSTANT;
  return SIDES.find((side) => stands(side) && !stands(otherSide(side))) ?? null;
}

export function step(timeline: Timeline, state: PlaybackState, event: PlaybackEvent): PlaybackStep {
  return finish(timeline, state, advance(timeline, settleArrivals(timeline, receive(timeline, state, event))));
}

function receive(timeline: Timeline, state: PlaybackState, event: PlaybackEvent): PlaybackState {
  switch (event.type) {
    case 'time': {
      const heading = state.seeking[event.side];
      const leftOver = heading !== null && Math.abs(event.at - heading) > SEEK_REACH;
      // Once both are done the clock reads the full length, not the last frame a player got to.
      if (state.phase === 'ended' || leftOver || !Number.isFinite(event.at)) {
        return state;
      }
      return {
        ...state,
        time: { ...state.time, [event.side]: event.at },
        seeking: { ...state.seeking, [event.side]: null },
      };
    }
    case 'finished': {
      const end = timeline.legs.at(-1)?.to[event.side];
      // A file can only run out on the last leg. Anything else is left over from before a seek.
      if (end === undefined || state.leg !== timeline.legs.length - 1 || state.seeking[event.side] !== null) {
        return state;
      }
      return { ...state, time: { ...state.time, [event.side]: end } };
    }
    case 'seeksDone':
      return { ...state, seeking: { a: null, b: null } };
    case 'play': {
      if (timeline.legs.length === 0) {
        return state;
      }
      const from = state.phase === 'ended' ? jump(timeline, state, state.loop?.[0] ?? 0) : state;
      return { ...from, phase: 'running' };
    }
    case 'pause':
      return state.phase === 'running' ? { ...state, phase: 'paused' } : state;
    case 'seek':
      return jump(timeline, state, state.loop ? clampTo(event.to, state.loop) : event.to);
    case 'rate':
      return { ...state, rate: event.rate };
    case 'loop': {
      const looped = { ...state, loop: event.loop };
      const playhead = playheadOf(timeline, state);
      return event.loop && clampTo(playhead, event.loop) !== playhead ? jump(timeline, looped, event.loop[0]) : looped;
    }
  }
}

function jump(timeline: Timeline, state: PlaybackState, playhead: number): PlaybackState {
  const target = clampTo(playhead, [0, timeline.total]);
  const legIndex = Math.max(0, legAt(timeline, target));
  const leg = timeline.legs[legIndex];
  if (!leg) {
    return state;
  }
  const time = timesInLeg(leg, target);
  const heading = (side: Side) =>
    state.seeking[side] === null && Math.abs(state.time[side] - time[side]) < INSTANT ? null : time[side];
  return {
    ...state,
    phase: state.phase === 'ended' ? 'paused' : state.phase,
    leg: legIndex,
    time,
    seeking: { a: heading('a'), b: heading('b') },
  };
}

/** Where this leg stops for now: at its move, or earlier when the loop ends inside it. */
function stopOf(leg: Leg, loop: PlaybackState['loop']): { times: SideTimes; loops: boolean } {
  const loops = loop !== null && loop[1] <= leg.start + leg.length + INSTANT;
  return { times: loops ? timesInLeg(leg, loop[1]) : leg.to, loops };
}

function arrived(leg: Leg, state: PlaybackState, side: Side): boolean {
  const stop = stopOf(leg, state.loop).times[side];
  const atEndOfFile = leg.kind === 'afterLast' && stop >= leg.to[side] - INSTANT;
  return state.time[side] >= stop - (atEndOfFile ? END_SLACK : INSTANT);
}

/** Sends a player that ran past its move back to it while it waits. */
function settleArrivals(timeline: Timeline, state: PlaybackState): PlaybackState {
  const leg = timeline.legs[state.leg];
  if (!leg || state.phase !== 'running' || leg.kind === 'afterLast' || stopOf(leg, state.loop).loops) {
    return state;
  }
  const late = (side: Side) =>
    state.going[side] && state.seeking[side] === null && state.time[side] > leg.to[side] + OVERSHOOT;
  return SIDES.filter(late).reduce<PlaybackState>(
    (settled, side) => ({
      ...settled,
      time: { ...settled.time, [side]: leg.to[side] },
      seeking: { ...settled.seeking, [side]: leg.to[side] },
    }),
    state,
  );
}

const settled = (state: PlaybackState) => everySide((side) => state.seeking[side] === null);

function advance(timeline: Timeline, state: PlaybackState): PlaybackState {
  const leg = timeline.legs[state.leg];
  if (!leg || state.phase !== 'running' || !settled(state) || !everySide((side) => arrived(leg, state, side))) {
    return state;
  }
  if (state.loop && stopOf(leg, state.loop).loops) {
    return jump(timeline, state, state.loop[0]);
  }
  if (state.leg === timeline.legs.length - 1) {
    return { ...state, phase: 'ended', time: leg.to };
  }
  return advance(timeline, { ...state, leg: state.leg + 1 });
}

function shouldGo(timeline: Timeline, state: PlaybackState, side: Side): boolean {
  const leg = timeline.legs[state.leg];
  return (
    leg !== undefined &&
    state.phase === 'running' &&
    settled(state) &&
    !arrived(leg, state, side) &&
    playheadInLeg(leg, state.time) >= leg.start + leg.delay[side] - INSTANT
  );
}

/** Turns the difference between two states into what each player has to do. */
function finish(timeline: Timeline, before: PlaybackState, after: PlaybackState): PlaybackStep {
  const going = { a: shouldGo(timeline, after, 'a'), b: shouldGo(timeline, after, 'b') };
  const commands: PlayerCommand[] = [];
  for (const side of SIDES) {
    if (before.going[side] && !going[side]) {
      commands.push({ side, run: 'pause' });
    }
  }
  for (const side of SIDES) {
    const to = after.seeking[side];
    if (to !== null && to !== before.seeking[side]) {
      commands.push({ side, run: 'seek', to });
    }
  }
  for (const side of SIDES) {
    if (going[side] && (!before.going[side] || before.rate !== after.rate)) {
      commands.push({ side, run: 'play', rate: after.rate });
    }
  }
  return { state: { ...after, going }, commands };
}
