import { describe, expect, it } from 'vitest';
import type { TickStatus } from '@boardsesh/shared-schema';
import type { ReviewClip } from '../review';
import { suggestOutcomes, type OutcomePredictor } from '../suggest-outcome';

const project = {
  boardName: 'kilter',
  climbUuid: 'tall',
  climbName: 'Tall Order',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: 'session',
  tickUuid: 'tick',
};
const base: ReviewClip = {
  id: '',
  addedAt: 1,
  filmedMs: 1,
  durationMs: 20,
  width: 100,
  height: 100,
  bytes: 500,
  project,
  outcome: null,
};
const take = (id: string, filmedMs: number | null, patch: Partial<ReviewClip> = {}) => ({
  ...base,
  id,
  filmedMs,
  ...patch,
});
const read = (clips: ReviewClip[], status: TickStatus, predict?: OutcomePredictor, filed?: number) => {
  const logs = new Map([['tick', { at: 100, status }]]);
  const sends = new Map(filed === undefined ? [] : [['tick', { send: filed }]]);
  return Object.fromEntries(
    [...suggestOutcomes(clips, new Map(), logs, sends, predict)].map(([id, { outcome }]) => [id, outcome]),
  );
};

describe('attempt or send from the logbook', () => {
  it('does not turn earlier recordings into tries when a shared video competes for the send', () => {
    const earlier = take('first', 10);
    const shared = take('shared', 50, { needsConfirmation: true });
    const clips = [earlier, shared];
    expect(read(clips, 'send')).toEqual({});
    expect(read(clips, 'flash')).toEqual({});
    expect(read(clips, 'send', ({ id }) => (id === 'shared' ? { outcome: 'send', confidence: 1 } : null))).toEqual({});
    expect(read(clips, 'send', undefined, 80)).toEqual({ first: 'try' });
    expect(read([earlier, { ...shared, outcome: 'send' }], 'send')).toEqual({ first: 'try' });
    expect(read(clips, 'attempt')).toEqual({ first: 'try' });
  });

  it('reads videos started before a logged attempt as attempts, and says nothing about later ones', () => {
    // The climber may have sent it right after giving up on the log.
    expect(read([take('a', 10), take('b', 95), take('c', 150)], 'attempt')).toEqual({ a: 'try', b: 'try' });
  });

  it('never hands the send of a log to a video left behind once it is in Your videos', () => {
    expect(read([take('a', 10), take('b', 50), take('d', 98)], 'send', undefined, 95)).toEqual({ a: 'try', b: 'try' });
    expect(read([take('a', 10)], 'flash', undefined, 95)).toEqual({});
  });

  it('gives the send to the last video started before the log, in any import order', () => {
    // The third is still recording when the log lands. The fourth is a repeat.
    expect(read([take('c', 95), take('a', 10), take('d', 120), take('b', 50)], 'send')).toEqual({
      a: 'try',
      b: 'try',
      c: 'send',
    });
  });

  it('never calls an earlier video a failed try on a flash', () => {
    expect(read([take('a', 10), take('b', 50)], 'flash')).toEqual({ b: 'send' });
  });

  it('checks saved attempts for this tick only, between the candidate start and the log', () => {
    const clips = [take('clip', 50)];
    const proposals = (times: number[], status: TickStatus = 'send', send?: number) => {
      const filed = new Map([
        ['unrelated', { attempts: new Set([75]) }],
        ['tick', { attempts: new Set(times), send }],
      ]);
      return suggestOutcomes(clips, new Map(), new Map([['tick', { status, at: 100 }]]), filed).get('clip')?.outcome;
    };
    expect(proposals([101, 49])).toBe('send');
    expect(proposals([101, 49, 60])).toBeUndefined();
    expect(proposals([101, 49, 60], 'flash')).toBeUndefined();
    expect(proposals([60], 'attempt')).toBe('try');
    expect(proposals([60], 'send', 90)).toBe('try');
  });

  it('leaves every video tied for the latest start open, in either pick order', () => {
    const clips = [take('earlier', 10), take('a', 100), take('b', 100), take('c', 100), take('later', 110)];
    for (const order of [clips, clips.toReversed()]) {
      expect(read(order, 'send')).toEqual({ earlier: 'try' });
      expect(read(order, 'flash')).toEqual({});
      expect(read(order, 'attempt')).toEqual({ earlier: 'try', a: 'try', b: 'try', c: 'try' });
    }
  });

  it('does not pass a send to the other copy when a tied video is answered', () => {
    for (const outcome of ['try', 'send'] as const) {
      const clips = [take('answered', 90, { outcome }), take('other', 90)];
      expect(read(clips, 'send')).toEqual({});
    }
  });

  it('still picks a unique last start when only earlier videos tie', () => {
    const clips = [take('a', 20), take('b', 20), take('last', 21)];
    expect(read(clips, 'send')).toEqual({ a: 'try', b: 'try', last: 'send' });
    expect(read(clips, 'flash')).toEqual({ last: 'send' });
  });

  it('keeps answers already given and never hands their send to another video', () => {
    expect(read([take('a', 10), take('b', 50, { outcome: 'send' }), take('c', 60)], 'send')).toEqual({ a: 'try' });
    expect(read([take('a', 10), take('b', 50, { outcome: 'try' })], 'send')).toEqual({ a: 'try' });
  });

  it('suggests nothing without a log, a time or a matching climb', () => {
    const unlogged = { ...project, tickUuid: null };
    expect(
      read([take('a', null), take('b', 5, { project: unlogged }), take('c', 5, { project: null })], 'send'),
    ).toEqual({});
    expect(suggestOutcomes([take('a', 5)], new Map(), new Map()).size).toBe(0);
  });

  it('follows the suggested climb until another one is chosen', () => {
    const suggested = { project, wallAt: null, tickAt: 100 };
    const matches = new Map([['a', { suggested, candidates: [suggested] }]]);
    const logs = new Map([['tick', { at: 100, status: 'send' as const }]]);
    expect(suggestOutcomes([take('a', 5, { project: null })], matches, logs).get('a')).toEqual({
      outcome: 'send',
      source: 'log',
    });
    const other = { ...project, climbUuid: 'other', tickUuid: null };
    expect(suggestOutcomes([take('a', 5, { project: other })], matches, logs).size).toBe(0);
  });

  it('puts the logbook over a look at the video, and only marks where they disagree', () => {
    const predict: OutcomePredictor = ({ id }) => (id === 'c' ? null : { outcome: 'try', confidence: 0.9 });
    const clips = [take('a', 5), take('b', 6, { outcome: 'send' }), take('d', 7, { project: null })];
    const logs = new Map([['tick', { at: 100, status: 'send' as const }]]);
    const outcomes = suggestOutcomes(clips, new Map(), logs, undefined, predict);
    expect([...outcomes]).toEqual([
      ['a', { outcome: 'try', source: 'log' }],
      ['d', { outcome: 'try', source: 'model', confidence: 0.9 }],
    ]);
    expect(read([take('c', 5)], 'send', predict)).toEqual({ c: 'send' });
    const topped: OutcomePredictor = ({ id }) => (id === 'a' ? { outcome: 'send', confidence: 0.95 } : null);
    // The log says which video is the send. A guess about an earlier one does not move it.
    expect(read([take('a', 5), take('b', 6)], 'send', topped)).toEqual({ a: 'try', b: 'send' });
    const disputed = suggestOutcomes([take('a', 5), take('b', 6)], new Map(), logs, undefined, topped);
    expect(disputed.get('a')).toEqual({ outcome: 'try', source: 'log', laterSendId: 'b', isDisputed: true });
    expect(disputed.get('b')).toEqual({ outcome: 'send', source: 'log', hasOtherTake: true });
  });
});
