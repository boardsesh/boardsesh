import { describe, expect, it, vi } from 'vitest';
import type { FiledLog, ReviewClip } from '../../review';
import type { ReadClip } from '../../review-groups';
import { buildQueue, newPass, nextQueue, sureVideos } from '../queue';
import type { CheckAnswer, CheckContext } from '../types';
import { at, cardIds, climb, contextOf, film, log, placesOf } from './import';
import { drawer, randomAnswer, randomImport } from './random-import';

vi.mock('../../../../../modules/attempt-storage/src', () => ({ attemptStorage: {} }));

const suggestedIn = (answers: readonly CheckAnswer[]) => answers.find(({ isSuggested }) => isSuggested)?.id;

describe('the label of a send log', () => {
  const early = film('early', 40);
  const late = film('late', 42);
  const videos = [early, late];
  const context = contextOf(videos, { ticks: [log('c', 43)] });
  const withFiled = (filed: FiledLog): CheckContext => ({ ...context, filed: new Map([['log c', filed]]) });

  it('asks about every take while nobody said which one is the send', () => {
    const queue = buildQueue(videos, context);
    expect(queue.sure).toEqual([]);
    expect(cardIds(queue)).toEqual(['send-or-attempt:late', 'send-or-attempt:early']);
    expect(queue.cards.map(({ answers }) => suggestedIn(answers))).toEqual(['send', 'try']);
  });

  it('takes one tap on the first card for three videos of one log', () => {
    const three = [film('a', 38), early, late];
    const inReview = contextOf(three, { ticks: [log('c', 43)] });
    const shown = buildQueue(three, inReview);
    expect(cardIds(shown)).toEqual(['send-or-attempt:late', 'send-or-attempt:a', 'send-or-attempt:early']);
    const answer = { cardId: shown.cards[0].id, answerId: 'send' };
    const { queue } = nextQueue(shown, answer, three, inReview, newPass);
    expect(queue).toMatchObject({ cards: [], sure: ['a', 'early', 'late'] });
  });

  it('moves the send only among the videos of its own log, and leaves the rest in filming order', () => {
    const unlogged = { project: climb('other') };
    const mixed = [
      film('before', 30, unlogged),
      early,
      film('between', 41, unlogged),
      late,
      film('after', 50, unlogged),
    ];
    const later = [film('d1', 60), film('d2', 62)];
    const all = [...mixed, ...later];
    const inReview = contextOf(all, { ticks: [log('c', 43), log('d', 63)] });
    expect(buildQueue(all, inReview).cards.flatMap(({ videoIds }) => videoIds)).toEqual([
      'before',
      'late',
      'between',
      'early',
      'after',
      'd2',
      'd1',
    ]);
  });

  it('still asks about the earlier take once the last one was an attempt, and calls it nothing', () => {
    const shown = buildQueue(videos, context);
    const answer = { cardId: 'send-or-attempt:late', answerId: 'try' };
    const { queue } = nextQueue(shown, answer, videos, context, newPass);
    expect(queue.sure).toEqual(['late']);
    expect(cardIds(queue)).toEqual(['send-or-attempt:early']);
    expect(suggestedIn(queue.cards[0].answers)).toBeUndefined();
  });

  it('settles the earlier take once the climber points out the send', () => {
    const answer = { cardId: 'send-or-attempt:late', answerId: 'send' };
    const { queue } = nextQueue(buildQueue(videos, context), answer, videos, context, newPass);
    expect(queue).toMatchObject({ cards: [], sure: ['early', 'late'] });
  });

  it.each<[string, FiledLog]>([
    ['an attempt', { attempts: new Set([at(40)]) }],
    ['an attempt from long before', { hasTry: true }],
  ])('asks about the last take when %s of that log is filed', (_, filed) => {
    expect(buildQueue([late], withFiled(filed))).toMatchObject({ sure: [], cards: [{ id: 'send-or-attempt:late' }] });
  });

  it('settles only what was filmed before the first send that is filed', () => {
    expect(buildQueue([early], withFiled({ send: at(42) })).sure).toEqual(['early']);
    expect(buildQueue([early], withFiled({ send: at(42), firstSend: at(39) })).sure).toEqual([]);
    // A send without a filming time: nobody knows what came before it.
    expect(buildQueue([early], withFiled({ send: at(42), firstSend: 0 })).sure).toEqual([]);
    expect(buildQueue([late], withFiled({ send: at(40) })).sure).toEqual([]);
  });

  it('goes by the first of two sends, when the last one is filed and also before that', () => {
    const first = film('first', 39, { project: climb('c', { tickUuid: 'log c' }), outcome: 'send' });
    const last = film('last', 42.5, { project: climb('c', { tickUuid: 'log c' }), outcome: 'send' });
    expect(buildQueue([first, early, last], context).sure).toEqual(['first', 'last']);
    expect(buildQueue([first, early], withFiled({ send: at(42.5) })).sure).toEqual(['first']);
  });

  it('counts a take without a filming time', () => {
    const undated = film('undated', null, { project: climb('c', { tickUuid: 'log c' }) });
    expect(buildQueue([late], context).sure).toEqual(['late']);
    expect(buildQueue([late, undated], context).sure).toEqual([]);
  });
});

describe('answers of the climber without a logbook', () => {
  const both = film('both', 0, { project: climb('a'), outcome: 'send' });
  const others = [
    film('climb only', 10, { project: climb('a', { tickUuid: 'log a' }) }),
    film('label only', 20, { outcome: 'try' }),
    film('neither', 30),
  ];
  const videos = [both, ...others];
  const context = contextOf(videos, { ticks: [log('a', 11), log('b', 21), log('c', 31)] });

  it.each([
    ['none', { since: Infinity }],
    ['an unreadable', { since: Number.NaN }],
  ])('are all that is sure with %s logbook', (_, unknown) => {
    expect(buildQueue(videos, { ...context, ...unknown }).sure).toEqual(['both']);
  });

  it('stand on their own when what was filed is not known, and a log labels nothing', () => {
    const queue = buildQueue(videos, { ...context, filed: undefined });
    expect(queue.sure).toEqual(['both', 'label only']);
  });

  it('are needed whatever the check or the model guess', () => {
    const guessed = { ...context, since: Infinity, predict: () => ({ outcome: 'send', confidence: 1 }) as const };
    expect(buildQueue(videos, guessed).sure).toEqual(['both']);
  });
});

it('is not sure about a video that was skipped', () => {
  const videos = [film('a', 0)];
  const context = contextOf(videos, { ticks: [log('a', 1)] });
  const pass = { ...newPass, skipped: new Set(['a']) };
  expect(sureVideos(videos, context, newPass)).toHaveLength(1);
  expect(sureVideos(videos, context, pass)).toEqual([]);
});

/** What the archive says about these logs once the videos are filed. */
function fileThem(filed: CheckContext['filed'], saved: readonly ReadClip[]) {
  const after = new Map(filed);
  for (const { clip, project, outcome } of saved) {
    if (!project?.tickUuid) {
      continue;
    }
    const before = after.get(project.tickUuid);
    const time = clip.filmedMs ?? clip.addedAt;
    if (outcome === 'send') {
      const first = clip.filmedMs ?? 0;
      const { isSendUnconfirmed, ...others } = before ?? {};
      const isUnsure = clip.outcome !== 'send' && (before?.send === undefined || isSendUnconfirmed);
      after.set(project.tickUuid, {
        ...others,
        ...(isUnsure && { isSendUnconfirmed: true }),
        send: Math.max(before?.send ?? time, time),
        firstSend: Math.min(before?.firstSend ?? before?.send ?? first, first),
      });
    } else {
      after.set(project.tickUuid, {
        ...before,
        ...(clip.filmedMs !== null && { attempts: new Set([...(before?.attempts ?? []), time]) }),
        hasTry: true,
      });
    }
  }
  return after;
}

describe('any import', () => {
  it('has every video in exactly one place, whatever is answered', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const draw = drawer(seed);
      const { videos, context } = randomImport(draw);
      let step = { queue: buildQueue(videos, context), videos };
      for (let turn = 0; step.queue.cards.length > 0; turn++) {
        const places = placesOf(step.queue, step.videos, context);
        expect(places, 'seed ' + seed).toMatchObject({ isPartition: true, agrees: true });
        expect(new Set(cardIds(step.queue)).size).toBe(step.queue.cards.length);
        expect(turn, 'seed ' + seed + ' never ends').toBeLessThan(60);
        step = randomAnswer(draw, step.queue, step.videos, context);
      }
      expect(placesOf(step.queue, step.videos, context)).toMatchObject({ isPartition: true, agrees: true });
    }
  });

  it('makes nothing sure by filing some of what is sure', () => {
    let filings = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const draw = drawer(seed);
      let { videos, context } = randomImport(draw);
      let queue = buildQueue(videos, context);
      for (let turn = draw(4); turn > 0 && queue.cards.length > 0; turn--) {
        ({ queue, videos } = randomAnswer(draw, queue, videos, context));
      }
      // File in several goes, each time a part of what is sure by then.
      for (let go = 0; go < 3 && context.filed; go++) {
        const known = new Set(sureVideos(videos, context, queue.pass).map(({ clip }) => clip.id));
        const saved = sureVideos(videos, context, queue.pass).filter(() => draw(2));
        const gone = new Set(saved.map(({ clip }) => clip.id));
        filings += gone.size;
        videos = videos.filter(({ id }: ReviewClip) => !gone.has(id));
        context = { ...context, filed: fileThem(context.filed, saved) };
        const fresh = sureVideos(videos, context, queue.pass).filter(({ clip }) => !known.has(clip.id));
        expect(
          fresh.map(({ clip, outcome }) => clip.id + ' ' + outcome),
          'seed ' + seed,
        ).toEqual([]);
      }
    }
    expect(filings).toBeGreaterThan(500);
  });
});
