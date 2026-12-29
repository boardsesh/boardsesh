import type { Ending } from '../../review-groups';
import type { FiledLog, ReviewClip } from '../../review';
import { nextQueue } from '../queue';
import type { CheckContext, CheckQueue } from '../types';
import { at, climb, contextOf, film, lit, log } from './import';
import { scanOf } from './scan';

/** The same numbers for the same seed. */
export function drawer(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}
type Draw = ReturnType<typeof drawer>;

const statuses = ['send', 'flash', 'attempt'] as const;
const endings: (Ending | undefined)[] = [
  undefined,
  { priority: 'possible', loop: [1, 2] },
  { priority: 'check' },
  { priority: 'replay', loop: [1, 2] },
];

function filedFor(draw: Draw): FiledLog {
  const sentAt = draw(2) ? at(draw(60) / 2) : undefined;
  const triedAt = draw(2) ? at(draw(60) / 2) : undefined;
  return {
    ...(sentAt !== undefined && { send: sentAt, firstSend: draw(4) ? sentAt : 0 }),
    ...(triedAt !== undefined && { attempts: new Set([triedAt]), hasTry: true as const }),
  };
}

/** Any mix of logs, lights, flags, answers, earlier saves and what the finish check and the model said. */
export function randomImport(draw: Draw): { videos: readonly ReviewClip[]; context: CheckContext } {
  const ticks = Array.from({ length: draw(5) }, (_, index) => log('t' + index, draw(60) / 2, statuses[draw(3)]));
  const chosen = () => {
    const tick = ticks[draw(ticks.length + 1)];
    return tick ? climb(tick.climbUuid, { tickUuid: tick.uuid, sessionId: 'session' }) : climb('chosen');
  };
  const videos = Array.from({ length: 1 + draw(12) }, (_, index) =>
    film('v' + index, draw(9) ? draw(60) / 2 : null, {
      ...(!draw(6) && { needsConfirmation: true }),
      ...(!draw(8) && { missing: true }),
      ...(!draw(3) && { project: chosen() }),
      ...(!draw(4) && { outcome: draw(2) ? 'send' : 'try' }),
      durationMs: draw(4) ? 20_000 : 90_000,
    }),
  );
  const context = contextOf(videos, {
    ticks,
    walls: Array.from({ length: draw(4) }, (_, index) => lit('w' + index, draw(30))),
    since: [-Infinity, -Infinity, -Infinity, -Infinity, Infinity, at(10)][draw(6)],
    filed: draw(8) ? new Map(ticks.filter(() => !draw(3)).map(({ uuid }) => [uuid, filedFor(draw)])) : undefined,
    turns: new Map(videos.filter(() => !draw(3)).map(({ id }) => [id, { breaks: [{ at: 40_000 }] }])),
    ...(draw(2) && {
      readScan: scanOf(Object.fromEntries(videos.filter(() => draw(3)).map(({ id }) => [id, endings[draw(4)]]))),
    }),
    ...(!draw(4) && { predict: () => ({ outcome: 'send', confidence: 0.9 }) }),
  });
  return { videos, context };
}

/** Taps any answer of any card, or Skip. */
export function randomAnswer(draw: Draw, queue: CheckQueue, videos: readonly ReviewClip[], context: CheckContext) {
  const card = queue.cards[draw(queue.cards.length)];
  const answer = card.answers[draw(card.answers.length)];
  const event = draw(5)
    ? { cardId: card.id, answerId: answer.id, ...(answer.id === 'other' && { picked: climb('picked') }) }
    : ({ cardId: card.id, skip: true } as const);
  return nextQueue(queue, event, videos, context, queue.pass);
}
