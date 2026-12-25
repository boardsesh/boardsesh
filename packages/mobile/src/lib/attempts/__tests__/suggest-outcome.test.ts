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
const read = (clips: ReviewClip[], status: TickStatus, predict?: OutcomePredictor, at = 100) =>
  Object.fromEntries(
    [...suggestOutcomes(clips, new Map(), new Map([['tick', { at, status }]]), predict)].map(([id, { outcome }]) => [
      id,
      outcome,
    ]),
  );

describe('attempt or send from the logbook', () => {
  it('reads every video of a logged attempt as an attempt', () => {
    expect(read([take('a', 10), take('b', 150)], 'attempt')).toEqual({ a: 'try', b: 'try' });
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

  it('prefers a confident look at the video over the log, but not over a tapped answer', () => {
    const predict: OutcomePredictor = ({ id }) => (id === 'c' ? null : { outcome: 'try', confidence: 0.9 });
    const clips = [take('a', 5), take('b', 6, { outcome: 'send' }), take('d', 7, { project: null })];
    const outcomes = suggestOutcomes(clips, new Map(), new Map([['tick', { at: 100, status: 'send' }]]), predict);
    expect([...outcomes]).toEqual([
      ['a', { outcome: 'try', source: 'model', confidence: 0.9 }],
      ['d', { outcome: 'try', source: 'model', confidence: 0.9 }],
    ]);
    expect(read([take('c', 5)], 'send', predict)).toEqual({ c: 'send' });
  });
});
