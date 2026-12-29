import { describe, expect, it, vi } from 'vitest';
import { viewScan, type Reading } from '../../ending-scan-readings';
import type { Ending } from '../../review-groups';
import type { ReviewClip } from '../../review';
import { buildQueue, nextQueue, sureVideos } from '../queue';
import type { CheckAnswer, ReadScan } from '../types';
import { at, cardIds, climb, contextOf, film, lit, log } from './import';

vi.mock('../../../../../modules/attempt-storage/src', () => ({ attemptStorage: {} }));

const suggested = (answers: readonly CheckAnswer[]) =>
  answers.flatMap(({ id, suggestedBy }) => (suggestedBy ? [id + ' by ' + suggestedBy] : []));

/** The check read these videos, and found this. */
function scanOf(found: Record<string, Ending | undefined>): ReadScan {
  return (clips, outcomes) => {
    const readings = new Map(
      clips
        .filter(({ id }) => id in found)
        .map((clip): [string, Reading] => [
          clip.id,
          {
            sourceRevision: clip.sourceRevision,
            listedMs: clip.durationMs,
            state: 'checked',
            awaitingRead: false,
            bystander: false,
            hint: found[clip.id],
          },
        ]),
    );
    return viewScan({ clips, readings, outcomes, isRunning: false });
  };
}
const possible: Ending = { priority: 'possible', loop: [1, 2] };
const check: Ending = { priority: 'check' };

describe('which climb', () => {
  it('starts with the climb that was lit, which is never sure', () => {
    const videos = [film('a', 1), film('b', 2)];
    const context = contextOf(videos, { walls: [lit('glow', 0)] });
    const { cards, sure } = buildQueue(videos, context);
    expect(sure).toEqual([]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ type: 'which-climb', videoIds: ['a', 'b'] });
    expect(cards[0].answers[0]).toMatchObject({
      climb: { climbUuid: 'glow', tickUuid: null },
      isSuggested: true,
      suggestedBy: 'wall',
      detail: { key: 'bulk.wall', times: { time: at(0) } },
    });
    expect(cards[0].answers.at(-1)).toMatchObject({ id: 'other', isSuggested: false });
    const event = { cardId: cards[0].id, answerId: cards[0].answers[0].id };
    // The wall never says whether they sent, so that is asked next.
    expect(cardIds(nextQueue(buildQueue(videos, context), event, videos, context).queue)).toEqual([
      'send-or-attempt:a',
      'send-or-attempt:b',
    ]);
  });

  it('is asked again for a lit climb with a label already on it', () => {
    const videos = [film('a', 1, { outcome: 'send' })];
    expect(buildQueue(videos, contextOf(videos, { walls: [lit('glow', 0)] })).cards[0].type).toBe('which-climb');
  });

  it('offers the closest logs with their times and suggests none', () => {
    const videos = [film('a', 0)];
    const { cards } = buildQueue(videos, contextOf(videos, { ticks: [log('near', 1), log('nearer', 0.6)] }));
    expect(cards[0].answers.map(({ id }) => id)).toEqual(['climb:log nearer', 'climb:log near', 'other']);
    expect(suggested(cards[0].answers)).toEqual([]);
    expect(cards[0].answers[1].detail).toEqual({ key: 'bulk.logged', times: { time: at(1) } });
  });

  it('names the next log for a try from long before it', () => {
    const videos = [film('a', 0)];
    const { cards } = buildQueue(videos, contextOf(videos, { ticks: [log('project', 40)] }));
    expect(cards[0].answers[0]).toMatchObject({
      id: 'climb:log project',
      detail: { key: 'bulk.next' },
      isSuggested: false,
    });
  });

  it('leaves a climb without a known angle to the picker', () => {
    const videos = [film('a', 1)];
    const { cards } = buildQueue(videos, contextOf(videos, { walls: [{ ...lit('glow', 0), angleKnown: false }] }));
    expect(cards[0].answers.map(({ id }) => id)).toEqual(['other']);
  });

  it('offers no climb twice when the previous one was also lit', () => {
    const videos = [film('a', 0, { project: climb('glow'), outcome: 'try' }), film('b', 3)];
    const { cards } = buildQueue(videos, contextOf(videos, { walls: [lit('glow', 2)] }));
    expect(cards[0].answers.map(({ id }) => id)).toEqual([expect.stringContaining('glow'), 'other']);
  });
});

describe('send or attempt', () => {
  const asked = (videos: ReviewClip[], context: ReturnType<typeof contextOf>) =>
    Object.fromEntries(
      buildQueue(videos, context).cards.map(({ id, answers }) => [id.split(':')[1], suggested(answers)]),
    );
  const single = [film('a', 0)];
  const pair = [film('before', 0), film('last', 1)];

  it('asks about a flash with earlier videos, and suggests only the last take', () => {
    const context = contextOf(pair, { ticks: [log('a', 2, 'flash')] });
    expect(asked(pair, context)).toEqual({ before: [], last: ['send by log'] });
  });

  it('asks when the check disagrees with the logged send or could not read it', () => {
    const ticks = [log('a', 1)];
    expect(asked(single, contextOf(single, { ticks }))).toEqual({});
    expect(asked(single, contextOf(single, { ticks, readScan: scanOf({ a: possible }) }))).toEqual({});
    expect(asked(single, contextOf(single, { ticks, readScan: scanOf({ a: undefined }) }))).toEqual({
      a: ['send by log'],
    });
    expect(asked(single, contextOf(single, { ticks, readScan: scanOf({ a: check }) }))).toEqual({ a: ['send by log'] });
  });

  it('suggests nothing when a logged attempt looks like a send', () => {
    const context = contextOf(single, { ticks: [log('a', 1, 'attempt')], readScan: scanOf({ a: possible }) });
    expect(asked(single, context)).toEqual({ a: [] });
  });

  it('still asks which take was the send when the check supports the last one', () => {
    const context = contextOf(pair, { ticks: [log('a', 2)], readScan: scanOf({ before: undefined, last: possible }) });
    expect(asked(pair, context)).toEqual({ last: ['send by log'] });
  });

  it('never takes the word of the check or the model', () => {
    const videos = [film('a', 0, { project: climb('chosen') })];
    expect(asked(videos, contextOf(videos))).toEqual({ a: [] });
    expect(asked(videos, contextOf(videos, { readScan: scanOf({ a: possible }) }))).toEqual({ a: ['send by scan'] });
    const predict = () => ({ outcome: 'try', confidence: 1 }) as const;
    const context = contextOf(videos, { predict });
    expect(asked(videos, context)).toEqual({ a: ['try by model'] });
    expect(sureVideos(videos, context)).toEqual([]);
  });

  it('asks when the model disagrees with the log', () => {
    const predict = () => ({ outcome: 'try', confidence: 1 }) as const;
    expect(asked(single, contextOf(single, { ticks: [log('a', 1)], predict }))).toEqual({ a: ['send by log'] });
  });

  it('asks about a shared recording, whatever was logged', () => {
    const videos = [film('a', 0, { needsConfirmation: true })];
    expect(asked(videos, contextOf(videos, { ticks: [log('a', 1)] }))).toEqual({ a: [] });
  });

  it('files the climb on screen with the answer', () => {
    const context = contextOf(pair, { ticks: [log('a', 2, 'flash')] });
    const { writes } = nextQueue(
      buildQueue(pair, context),
      { cardId: 'send-or-attempt:before', answerId: 'try' },
      pair,
      context,
    );
    expect(writes.get('before')).toMatchObject({ kind: 'set-outcome', outcome: 'try', project: { tickUuid: 'log a' } });
  });
});

describe('split a long video', () => {
  const turns = new Map([['long', { breaks: [{ at: 50_000 }, { at: 80_000 }], openedMs: 120_000 }]]);
  const videos = [film('long', 0, { durationMs: 120_000 })];
  const context = contextOf(videos, { ticks: [log('a', 2.5)], turns });
  const cardId = 'split-video:long';

  it('is asked although the log settles the rest', () => {
    const queue = buildQueue(videos, context);
    expect(queue.sure).toEqual([]);
    expect(queue.cards).toMatchObject([
      {
        id: cardId,
        question: { params: { count: 3 } },
        answers: [{ id: 'split', suggestedBy: 'scan' }, { id: 'keep' }],
      },
    ]);
  });

  it('is not asked again once it stays one', () => {
    const { queue, writes } = nextQueue(buildQueue(videos, context), { cardId, answerId: 'keep' }, videos, context);
    expect(writes.get('long')).toEqual({ kind: 'remember' });
    expect(queue).toMatchObject({ cards: [], sure: ['long'] });
  });

  it('hands on the breaks, and the original then needs an answer of its own', () => {
    const { queue, writes } = nextQueue(buildQueue(videos, context), { cardId, answerId: 'split' }, videos, context);
    expect(writes.get('long')).toEqual({ kind: 'split', turns: turns.get('long') });
    expect(cardIds(queue)).toEqual(['send-or-attempt:long']);
  });

  it('goes before the result, after the climb', () => {
    const unlogged = contextOf(videos, { turns });
    const first = buildQueue(videos, unlogged);
    expect(cardIds(first)).toEqual(['which-climb:long']);
    const event = { cardId: 'which-climb:long', answerId: 'other', picked: climb('found') };
    expect(cardIds(nextQueue(first, event, videos, unlogged).queue)).toEqual([cardId]);
  });

  it('leaves alone a video of a minute, one without breaks and one that was split', () => {
    const breaks = [{ at: 30_000 }];
    const others = [
      film('minute', 0, { durationMs: 60_000, project: climb('a'), outcome: 'try' }),
      film('none', 1, { durationMs: 90_000, project: climb('a'), outcome: 'try' }),
      film('part', 2, { durationMs: 90_000, project: climb('a'), outcome: 'try', needsConfirmation: true }),
    ];
    const found = new Map([
      ['minute', { breaks }],
      ['none', { breaks: [] }],
      ['part', { breaks }],
    ]);
    expect(buildQueue(others, contextOf(others, { turns: found })).cards).toEqual([]);
  });
});
