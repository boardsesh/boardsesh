import { describe, expect, it } from 'vitest';
import type { ReviewClip } from '../../review';
import { acceptedReadings } from '../../review-groups';
import { buildQueue, newPass, nextQueue, sureVideos } from '../queue';
import { checkQuestions } from '../registry';
import type { AnswerEvent, CheckContext, QuestionType } from '../types';
import { at, cardIds, climb, contextOf, film, lit, log, placesOf } from './import';

/** Answers one card after another, and checks after each that no video got lost. */
function run(videos: readonly ReviewClip[], context: CheckContext, events: readonly AnswerEvent[]) {
  let step = {
    queue: buildQueue(videos, context),
    videos,
    writes: new Map() as ReturnType<typeof nextQueue>['writes'],
  };
  for (const event of events) {
    step = nextQueue(step.queue, event, step.videos, context, step.queue.pass);
    expect(placesOf(step.queue, step.videos, context)).toMatchObject({ isPartition: true, agrees: true });
  }
  return step;
}

describe('an import of 12 videos with 8 logs', () => {
  const videos = [
    film('sent a', 0),
    film('try b', 20),
    film('sent c 1', 40),
    film('sent c 2', 42),
    film('flash before', 60),
    film('flash', 62),
    film('sent e', 80),
    film('sent f', 100),
    film('try g', 120),
    film('sent h', 140),
    film('no log 1', 200),
    film('no log 2', 203),
  ];
  const context = contextOf(videos, {
    ticks: [
      log('a', 1),
      log('b', 21, 'attempt'),
      log('c', 43),
      log('d', 63, 'flash'),
      log('e', 81),
      log('f', 101),
      log('g', 121, 'attempt'),
      log('h', 141),
    ],
  });

  it('asks only about what no log settles, the group first', () => {
    const queue = buildQueue(videos, context);
    expect(cardIds(queue)).toEqual([
      'which-climb:no log 1',
      'send-or-attempt:sent c 1',
      'send-or-attempt:sent c 2',
      'send-or-attempt:flash before',
      'send-or-attempt:flash',
    ]);
    expect(queue.cards[0].videoIds).toEqual(['no log 1', 'no log 2']);
    expect(queue.sure).toEqual(['sent a', 'try b', 'sent e', 'sent f', 'try g', 'sent h']);
    expect(placesOf(queue, videos, context)).toMatchObject({ isPartition: true, agrees: true });
  });

  it('hands auto-save what a save takes: a climb with its log, and a label', () => {
    const accepted = acceptedReadings(sureVideos(videos, context, newPass));
    expect(accepted.size).toBe(6);
    expect(accepted.get('sent a')).toMatchObject({ outcome: 'send', project: { tickUuid: 'log a' } });
    expect(accepted.get('try b')).toMatchObject({ outcome: 'try' });
  });

  it('does not depend on the order the videos come in', () => {
    expect(buildQueue([...videos].reverse(), context)).toEqual(buildQueue(videos, context));
  });

  it('asks everything while there is no logbook to go by', () => {
    const unread = { ...context, since: Infinity };
    const queue = buildQueue(videos, unread);
    expect(queue.sure).toEqual([]);
    expect(queue.cards.every(({ type }) => type === 'which-climb')).toBe(true);
    // The log on hand is still the best guess, and it stays one.
    expect(queue.cards[0].answers[0]).toMatchObject({
      climb: { climbUuid: 'a' },
      isSuggested: true,
      suggestedBy: 'log',
    });
    expect(sureVideos(videos, { ...context, since: Number.NaN }, newPass)).toEqual([]);
  });

  it('asks about a video from before the first log on hand', () => {
    const queue = buildQueue(videos, { ...context, since: at(10) });
    expect(queue.sure).not.toContain('sent a');
    expect(queue.sure).toContain('try b');
  });

  it('labels nothing when what was filed is not known', () => {
    const queue = buildQueue(videos, { ...context, filed: undefined });
    expect(queue.sure).toEqual([]);
    expect(queue.cards.filter(({ type }) => type === 'send-or-attempt')).toHaveLength(10);
  });
});

describe('one video', () => {
  it('needs no card with a log beside it', () => {
    const videos = [film('only', 0)];
    const queue = buildQueue(videos, contextOf(videos, { ticks: [log('a', 1)] }));
    expect(queue).toMatchObject({ cards: [], sure: ['only'] });
  });

  it('asks the climb and then the result without one', () => {
    const videos = [film('only', 0)];
    const context = contextOf(videos);
    const picked = climb('found');
    const { queue, writes } = run(videos, context, [{ cardId: 'which-climb:only', answerId: 'other', picked }]);
    expect(writes.get('only')).toEqual({ kind: 'set-climb', project: picked });
    expect(cardIds(queue)).toEqual(['send-or-attempt:only']);
    const done = nextQueue(
      queue,
      { cardId: 'send-or-attempt:only', answerId: 'send' },
      [film('only', 0, { project: picked })],
      context,
      queue.pass,
    );
    expect(done.writes.get('only')).toEqual({ kind: 'set-outcome', outcome: 'send', project: picked });
    expect(done.queue).toMatchObject({ cards: [], sure: ['only'] });
  });
});

describe('a day with no logs', () => {
  const videos = [film('a1', 0), film('a2', 3), film('a3', 6), film('b1', 30), film('b2', 33), film('c1', 60)];
  const context = contextOf(videos);

  it('asks once per pile, and offers the climb of the pile before', () => {
    const first = buildQueue(videos, context);
    expect(cardIds(first)).toEqual(['which-climb:a1', 'which-climb:b1', 'which-climb:c1']);
    expect(first.cards[0].question.params).toEqual({ count: 3 });
    expect(first.cards[0].answers.map(({ id }) => id)).toEqual(['other']);
    const { queue, videos: after } = run(videos, context, [
      { cardId: 'which-climb:a1', answerId: 'other', picked: climb('a') },
    ]);
    // The cards that were behind it keep their ids.
    expect(cardIds(queue)).toEqual([
      'which-climb:b1',
      'which-climb:c1',
      'send-or-attempt:a1',
      'send-or-attempt:a2',
      'send-or-attempt:a3',
    ]);
    expect(queue.cards[0].answers[0]).toMatchObject({ id: 'previous', climb: { climbUuid: 'a' }, isSuggested: false });
    const same = nextQueue(queue, { cardId: 'which-climb:b1', answerId: 'previous' }, after, context, queue.pass);
    expect([...same.writes.keys()]).toEqual(['b1', 'b2']);
    expect(same.videos.filter(({ project }) => project?.climbUuid === 'a')).toHaveLength(5);
  });

  it('only opens the picker while nothing is picked', () => {
    const before = buildQueue(videos, context);
    const { queue, writes } = nextQueue(
      before,
      { cardId: 'which-climb:a1', answerId: 'other' },
      videos,
      context,
      before.pass,
    );
    expect(writes.get('a3')).toEqual({ kind: 'pick-climb' });
    expect(queue).toEqual(before);
  });
});

describe('answers that settle later cards', () => {
  it('takes the label from the log of the climb that was chosen', () => {
    // Two climbs logged close together, so the clock can't tell which.
    const videos = [film('which', 0)];
    const context = contextOf(videos, { ticks: [log('a', 1, 'attempt'), log('b', 1.5)] });
    const { queue } = run(videos, context, [{ cardId: 'which-climb:which', answerId: 'climb:log a' }]);
    expect(queue).toMatchObject({ cards: [], sure: ['which'] });
  });

  it('settles the other takes once the send is known', () => {
    const videos = [film('first', 0), film('last', 0.5), film('copy', 0.5)];
    const context = contextOf(videos, { ticks: [log('a', 2)] });
    // Two recordings that started together: the log can't say which is the send.
    expect(cardIds(buildQueue(videos, context))).toEqual([
      'send-or-attempt:first',
      'send-or-attempt:last',
      'send-or-attempt:copy',
    ]);
    const { queue } = run(videos, context, [{ cardId: 'send-or-attempt:last', answerId: 'send' }]);
    expect(queue.sure).toEqual(['first', 'last']);
    expect(cardIds(queue)).toEqual(['send-or-attempt:copy']);
  });

  it('brings a card back when the answer is undone', () => {
    const videos = [film('sent', 1), film('early', 0)];
    const context = contextOf(videos, { ticks: [log('a', 2, 'flash')] });
    const before = buildQueue(videos, context);
    run(videos, context, [{ cardId: 'send-or-attempt:sent', answerId: 'send' }]);
    expect(buildQueue(videos, context, before.pass)).toEqual(before);
  });
});

describe('skip', () => {
  it('leaves every video of the card out of the rest of the pass, unanswered', () => {
    const videos = [film('a1', 0), film('a2', 3), film('b1', 30)];
    const context = contextOf(videos);
    const { queue, videos: after, writes } = run(videos, context, [{ cardId: 'which-climb:a1', skip: true }]);
    expect(queue.skipped).toEqual(['a1', 'a2']);
    expect([...writes.values()]).toEqual([{ kind: 'skip' }, { kind: 'skip' }]);
    expect(after).toEqual(videos);
    expect(cardIds(queue)).toEqual(['which-climb:b1']);
    // The next pass asks again.
    expect(cardIds(buildQueue(after, context))).toEqual(['which-climb:a1', 'which-climb:b1']);
  });

  it('never files a skipped video that a later answer settles', () => {
    // A shared recording leaves open whose send it was, so the log says nothing about the one before it.
    const videos = [film('early', 0), film('shared', 1, { needsConfirmation: true })];
    const context = contextOf(videos, { ticks: [log('a', 2)] });
    const answer = { cardId: 'send-or-attempt:shared', answerId: 'send' };
    expect(run(videos, context, [answer]).queue.sure).toEqual(['early', 'shared']);
    const { queue } = run(videos, context, [{ cardId: 'send-or-attempt:early', skip: true }, answer]);
    expect(queue).toMatchObject({ cards: [], skipped: ['early'], sure: ['shared'] });
  });
});

describe('a double tap', () => {
  const videos = [film('a', 0, { project: climb('a') }), film('b', 1, { project: climb('a') })];
  const context = contextOf(videos);
  const shown = buildQueue(videos, context);

  it.each([
    ['answer', { cardId: 'send-or-attempt:a', answerId: 'send' }],
    ['skip', { cardId: 'send-or-attempt:a', skip: true }],
  ] as const)('writes the %s once, also from the queue that was still on screen', (_, event) => {
    const once = nextQueue(shown, event, videos, context, shown.pass);
    expect(once.writes.size).toBe(1);
    const other = { cardId: event.cardId, answerId: 'try' };
    for (const again of [event, other]) {
      const twice = nextQueue(shown, again, once.videos, context, once.queue.pass);
      expect(twice.writes.size).toBe(0);
      expect(twice.queue).toEqual(once.queue);
    }
  });

  it('still takes an answer for a video that landed on a card with the same id', () => {
    const walls = [lit('glow', 0), lit('glow', 9)];
    const first = [film('a', 1)];
    const later = [...first, film('late', 10)];
    const both = contextOf(later, { walls });
    const card = buildQueue(first, both).cards[0];
    const answer = { cardId: card.id, answerId: card.answers[0].id };
    const once = nextQueue(buildQueue(first, both), answer, first, both, newPass);
    const landed = [...once.videos, later[1]];
    const queue = buildQueue(landed, both, once.queue.pass);
    expect(queue.cards[0]).toMatchObject({ id: card.id, videoIds: ['late'] });
    expect([...nextQueue(queue, answer, landed, both, queue.pass).writes.keys()]).toEqual(['late']);
  });
});

it('asks nothing about a video whose file is gone, and files it neither', () => {
  const videos = [film('gone', 0, { missing: true }), film('here', 30)];
  const context = contextOf(videos, { ticks: [log('a', 1), log('b', 31)] });
  const queue = buildQueue(videos, context);
  expect(queue).toMatchObject({ cards: [], sure: ['here'], unasked: ['gone'] });
  expect(placesOf(queue, videos, context)).toMatchObject({ isPartition: true, agrees: true });
});

describe('a fourth question', () => {
  const strangers = new Set(['friend']);
  const isThisYou: QuestionType = {
    id: 'is-this-you',
    scope: 'video',
    appliesTo: ({ id }) => strangers.has(id),
    question: () => ({ key: 'check.isThisYou.question' }),
    answers: () => [
      { id: 'me', label: { key: 'check.isThisYou.me' }, isSuggested: false },
      { id: 'other', label: { key: 'check.isThisYou.other' }, isSuggested: true, suggestedBy: 'scan' },
    ],
    apply: ({ id }) => ({ kind: id === 'me' ? 'remember' : 'leave-out' }),
  };
  const registry = [isThisYou, ...checkQuestions];

  it('takes its videos out of what is sure, and gives them back once answered', () => {
    const videos = [film('mine', 0), film('friend', 30)];
    const context = contextOf(videos, { ticks: [log('a', 1), log('b', 31)] });
    const queue = buildQueue(videos, context, newPass, registry);
    expect(cardIds(queue)).toEqual(['is-this-you:friend']);
    expect(placesOf(queue, videos, context, registry)).toMatchObject({ isPartition: true, agrees: true });
    const after = nextQueue(
      queue,
      { cardId: 'is-this-you:friend', answerId: 'me' },
      videos,
      context,
      newPass,
      registry,
    );
    expect(after.queue).toMatchObject({ cards: [], sure: ['mine', 'friend'] });
  });

  it('leaves out the video of somebody else, whatever a log says about it', () => {
    const videos = [film('mine', 0), film('friend', 30)];
    const context = contextOf(videos, { ticks: [log('a', 1), log('b', 31)] });
    const queue = buildQueue(videos, context, newPass, registry);
    const event = { cardId: 'is-this-you:friend', answerId: 'other' };
    const after = nextQueue(queue, event, videos, context, newPass, registry);
    expect(after.writes.get('friend')).toEqual({ kind: 'leave-out' });
    expect(after.queue).toMatchObject({ cards: [], sure: ['mine'], leftOut: ['friend'] });
    expect(placesOf(after.queue, after.videos, context, registry)).toMatchObject({ isPartition: true, agrees: true });
  });

  it('never files a video for want of a question about it', () => {
    const videos = [film('no log', 0)];
    const context = contextOf(videos);
    expect(buildQueue(videos, context, newPass, [isThisYou])).toMatchObject({
      cards: [],
      sure: [],
      unasked: ['no log'],
    });
  });
});
