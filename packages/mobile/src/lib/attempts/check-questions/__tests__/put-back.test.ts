import { describe, expect, it, vi } from 'vitest';
import { buildQueue, nextQueue } from '../queue';
import { cardIds, climb, contextOf, film, log } from './import';

vi.mock('../../../../../modules/attempt-storage/src', () => ({ attemptStorage: {} }));

const undone = { isPutBack: true } as const;
const onLog = climb('c', { tickUuid: 'log c', sessionId: 'session' });

describe('a video that was put back after it was filed', () => {
  it('is asked about, though a log would settle it', () => {
    const videos = [film('a', 40), film('b', 41, undone)];
    const queue = buildQueue(videos, contextOf(videos, { ticks: [log('c', 43, 'attempt')] }));
    expect(queue.sure).toEqual(['a']);
    expect(queue.cards.flatMap(({ videoIds }) => videoIds)).toEqual(['b']);
  });

  it('is asked about with the climb and the label that it had before', () => {
    const videos = [film('a', 40, { ...undone, project: onLog, outcome: 'send' })];
    const queue = buildQueue(videos, contextOf(videos, { ticks: [log('c', 43)] }));
    expect(queue.sure).toEqual([]);
    expect(cardIds(queue)).toHaveLength(1);
  });

  it('is not the send that settles an earlier take', () => {
    const videos = [film('early', 40), film('late', 42, { ...undone, project: onLog, outcome: 'send' })];
    expect(buildQueue(videos, contextOf(videos, { ticks: [log('c', 43)] })).sure).toEqual([]);
  });

  it('is sure once they answered, and settles the earlier take then', () => {
    const videos = [film('early', 40), film('late', 42, { ...undone, project: onLog })];
    const context = contextOf(videos, { ticks: [log('c', 43)] });
    const shown = buildQueue(videos, context);
    const card = shown.cards.find(({ videoIds }) => videoIds.includes('late'));
    const { queue, videos: after } = nextQueue(
      shown,
      { cardId: card?.id ?? '', answerId: 'send' },
      videos,
      context,
      shown.pass,
    );
    expect(after[1]).not.toHaveProperty('isPutBack');
    expect(queue.sure).toEqual(['early', 'late']);
  });
});

describe('a send that is filed already', () => {
  const videos = [film('early', 40)];
  const context = contextOf(videos, { ticks: [log('c', 43)] });
  const withSend = (unsure: { isSendUnconfirmed?: true }) => {
    const sentAt = (videos[0].filmedMs ?? 0) + 60_000;
    return { ...context, filed: new Map([['log c', { send: sentAt, firstSend: sentAt, ...unsure }]]) };
  };

  it('makes an earlier take an attempt when the climber said so', () => {
    expect(buildQueue(videos, withSend({})).sure).toEqual(['early']);
  });

  it('leaves an earlier take a question when it was filed by its time alone', () => {
    const queue = buildQueue(videos, withSend({ isSendUnconfirmed: true }));
    expect([queue.sure, cardIds(queue)]).toEqual([[], ['send-or-attempt:early']]);
  });
});
