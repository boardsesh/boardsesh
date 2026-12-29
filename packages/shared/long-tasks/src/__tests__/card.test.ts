import { describe, expect, it } from 'vitest';
import { aggregateCard, CARD_STALL_MS, type CardAggregate } from '../card';
import type { TaskRecord } from '../types';
import { fraction, task, words } from './task-fixture';

const NOW = 1_000_000;
const at = (id: string, value: number, changes: Partial<TaskRecord> = {}) =>
  task(id, { progress: fraction(value), startedAt: 1_000, updatedAt: NOW, ...changes });
const stale = { updatedAt: NOW - CARD_STALL_MS };

/** Runs the card through several moments and gives every aggregate. */
function through(...moments: readonly (readonly TaskRecord[])[]): CardAggregate[] {
  const shown: CardAggregate[] = [];
  for (const records of moments) {
    shown.push(aggregateCard(records, shown.at(-1) ?? null, { now: NOW }));
  }
  return shown;
}
const fractionsOf = (shown: readonly CardAggregate[]) =>
  shown.map((aggregate) => Math.round(aggregate.fraction * 10_000) / 10_000);

describe('who leads the card', () => {
  it('names the task started last and counts the others', () => {
    const records = [
      at('first', 0, { startedAt: 10 }),
      at('latest', 0, { startedAt: 30 }),
      at('second', 0, { startedAt: 20 }),
    ];
    expect(aggregateCard(records, null, { now: NOW })).toMatchObject({ lead: records[1], othersCount: 2 });
  });

  it('prefers one that started over one still queued, however new', () => {
    const queued = task('queued', { state: { is: 'queued' }, createdAt: 900_000, updatedAt: NOW });
    const running = at('running', 0);
    expect(aggregateCard([queued, running], null, { now: NOW }).lead).toBe(running);
    expect(aggregateCard([queued], null, { now: NOW }).lead).toBe(queued);
  });

  it('names a finished task only once every one has ended', () => {
    const finished = at('finished', 1, { state: { is: 'done' }, startedAt: 9_000 });
    const failed = at('failed', 0.4, {
      state: { is: 'failed', reason: words('x'), isRetryable: true },
      startedAt: 8_000,
    });
    const running = at('running', 0.5);
    expect(aggregateCard([finished, failed, running], null, { now: NOW })).toMatchObject({
      lead: running,
      othersCount: 2,
    });
    expect(aggregateCard([finished, failed], null, { now: NOW }).lead).toBe(finished);
  });

  it('leaves automatic work out', () => {
    const automatic = at('sync', 1, { origin: 'automatic', startedAt: 99_999 });
    const posting = at('post', 0.5);
    expect(aggregateCard([automatic, posting], null, { now: NOW })).toMatchObject({
      lead: posting,
      othersCount: 0,
      fraction: 0.5,
      countedIds: ['post'],
    });
    expect(aggregateCard([automatic], null, { now: NOW })).toMatchObject({ lead: null, othersCount: 0, fraction: 0 });
  });
});

describe('how far the card is', () => {
  it('keeps what it showed when a task joins or leaves, and moves on from there', () => {
    const shown = through(
      [at('post', 0.9)],
      [at('post', 0.9), at('scan', 0)],
      [at('post', 0.95), at('scan', 0.5)],
      [at('scan', 0.5)],
      [at('scan', 0.75)],
      [at('scan', 1, { state: { is: 'done' } })],
    );
    expect(fractionsOf(shown)).toEqual([0.9, 0.9, 0.95, 0.95, 0.975, 1]);
  });

  it('rebases when one task takes the place of another', () => {
    expect(fractionsOf(through([at('post', 0.5)], [at('scan', 0.2)], [at('scan', 0.6)]))).toEqual([0.5, 0.5, 0.75]);
  });

  it('never goes back when a task does', () => {
    expect(
      fractionsOf(through([at('post', 0.5)], [at('post', 0.2)], [at('post', 0.2, { progress: { type: 'unknown' } })])),
    ).toEqual([0.5, 0.5, 0.5]);
  });

  it('keeps its place with nothing on it for a moment', () => {
    expect(fractionsOf(through([at('post', 0.6)], [], [at('scan', 0)], [at('scan', 0.5)]))).toEqual([
      0.6, 0.6, 0.6, 0.8,
    ]);
  });

  it('stands still through joins, leaves and stalls while nobody works, with a finished task on it', () => {
    const finished = at('done', 1, { state: { is: 'done' } });
    const stuck = at('stuck', 0.1);
    const shown = through(
      [finished, stuck],
      [finished, stuck, at('flaps', 0.3)],
      [finished, stuck, at('flaps', 0.3, stale)],
      [finished, stuck, at('flaps', 0.3)],
      [stuck, at('flaps', 0.3)],
      [finished, stuck],
      [finished, at('stuck', 0.55)],
    );
    expect(fractionsOf(shown)).toEqual([0.55, 0.55, 0.55, 0.55, 0.55, 0.55, 0.775]);
  });

  it('goes to its ceiling when everything on it was at its end already', () => {
    const last = at('last', 1);
    expect(fractionsOf(through([at('first', 0.5)], [last], [{ ...last, state: { is: 'done' } }]))).toEqual([
      0.5, 0.99, 1,
    ]);
  });

  it('does not reach the end while something is unfinished', () => {
    const finished = at('post', 1, { state: { is: 'done' } });
    expect(fractionsOf(through([at('post', 1)], [finished]))).toEqual([0.99, 1]);
    expect(fractionsOf(through([finished, at('scan', 0.5, stale)]))).toEqual([0.75]);
  });
});

describe('a task with no tick', () => {
  it('leaves the mean but stays counted on the card, and joins again without a step back', () => {
    const shown = through(
      [at('post', 0.2), at('scan', 0.4)],
      [at('post', 0.2, stale), at('scan', 0.4)],
      [at('post', 0.2, stale), at('scan', 0.7)],
      [at('post', 0.2), at('scan', 0.7)],
      [at('post', 0.6), at('scan', 0.7)],
    );
    expect(fractionsOf(shown)).toEqual([0.3, 0.3, 0.65, 0.65, 0.7375]);
    expect(shown[1]).toMatchObject({ othersCount: 1, countedIds: ['scan'] });
    expect(shown[3]?.countedIds).toEqual(['post', 'scan']);
  });

  it('holds just short of the end when the others finish', () => {
    const shown = through(
      [at('post', 0.2, stale), at('scan', 0.9)],
      [at('post', 0.2, stale), at('scan', 1)],
      [at('post', 0.2, stale)],
      [at('post', 1, { state: { is: 'done' } })],
    );
    expect(fractionsOf(shown)).toEqual([0.9, 0.99, 0.99, 1]);
  });

  it('stays in when it is the last one, and the latest to tick stays when all have stalled', () => {
    expect(through([at('post', 0.2, stale)])[0]).toMatchObject({ fraction: 0.2, countedIds: ['post'] });
    const records = [at('post', 0.2, { updatedAt: 5 }), at('scan', 0.4, stale), at('cut', 0.6, { updatedAt: 6 })];
    expect(through(records)[0]?.countedIds).toEqual(['scan']);
  });

  it('counts as stalled at the limit it is given, by the tick time it is given', () => {
    const records = [at('post', 0.2, { updatedAt: NOW - 10 }), at('scan', 0.4)];
    expect(aggregateCard(records, null, { now: NOW, stallMs: 10 }).countedIds).toEqual(['scan']);
    expect(aggregateCard(records, null, { now: NOW, stallMs: 11 }).countedIds).toEqual(['post', 'scan']);
    expect(aggregateCard(records, null, { now: NOW, stallMs: 10, tickedAt: () => NOW }).countedIds).toEqual([
      'post',
      'scan',
    ]);
  });
});

it('never goes back over a long run of joins, leaves and stalls', () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  let previous: CardAggregate | null = null;
  for (let step = 0; step < 2_000; step += 1) {
    const records = ['a', 'b', 'c', 'd']
      .filter(() => random() > 0.4)
      .map((id) => at(id, random(), random() > 0.7 ? stale : {}));
    const next: CardAggregate = aggregateCard(records, previous, { now: NOW });
    expect(next.fraction).toBeGreaterThanOrEqual(previous?.fraction ?? 0);
    expect(next.fraction).toBeLessThan(1);
    expect(next.countedIds.length > 0).toBe(records.length > 0);
    previous = next;
  }
});
