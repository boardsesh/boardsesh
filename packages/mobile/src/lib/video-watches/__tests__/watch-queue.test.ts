import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GATHER_MS, WatchQueue } from '../watch-queue';
import type { Look } from '../watch-look';

const detail = {
  furthestMs: 4000,
  watchedMs: 5000,
  replays: 0,
  slowedDown: false,
  openedClimb: false,
  putOnBoard: true,
};
const START = Date.parse('2026-12-25T18:00:00.000Z');
const look = (number: number, how: Partial<Look> = {}): Look => ({
  id: `video-${number}`,
  watchedAt: new Date(START + number * 1000).toISOString(),
  ...how,
});

/** The phone and the server around the queue. */
const world = {
  stored: null as string | null,
  /** The account whose token is on this phone, and its number. */
  tokenOf: 'alex' as string | null,
  generation: 1,
  mayTell: 'yes' as 'yes' | 'no' | 'unknown',
  sent: [] as { ids: string[]; looks: readonly Look[]; sentAt: string; signal: AbortSignal }[],
  /** What the server does with the next request. */
  answer: async (): Promise<unknown> => true,
};
/** Another start of the app, with what this phone kept. */
function start(account: string | null = 'alex') {
  const queue = new WatchQueue({
    storage: {
      read: () => world.stored,
      write: (looks) => void (world.stored = looks),
      remove: () => void (world.stored = null),
    },
    send: async (looks, sentAt, signal) => {
      world.sent.push({ ids: looks.map(({ id }) => id), looks, sentAt, signal });
      await world.answer();
    },
    now: () => Date.now(),
    generation: () => world.generation,
    isSignedInAs: async (asked) => world.tokenOf === asked,
    mayTellHow: () => world.mayTell,
  });
  queue.setAccount(account);
  return queue;
}
const settled = () => vi.advanceTimersByTimeAsync(0);
const waits = () => vi.advanceTimersByTimeAsync(GATHER_MS);
const noSignal = async () => {
  throw new Error('Network request failed');
};
/** A request that is on its way until the test lets it arrive. */
function onItsWay() {
  let arrive = () => {};
  world.answer = () => new Promise((resolve) => (arrive = () => resolve(true)));
  return () => arrive();
}
const keptIds = () =>
  ((JSON.parse(world.stored ?? '{"looks":[]}') as { looks: Look[] }).looks ?? []).map(({ id }) => id);

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  Object.assign(world, {
    stored: null,
    tokenOf: 'alex',
    generation: 1,
    mayTell: 'yes',
    sent: [],
    answer: async () => true,
  });
});
afterEach(() => vi.useRealTimers());

describe('sending', () => {
  it('gathers a few videos into one request, and then has nothing left', async () => {
    const queue = start();
    queue.keep(look(1, detail), 1);
    await vi.advanceTimersByTimeAsync(GATHER_MS / 2);
    queue.keep(look(2), 1);
    expect(world.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(GATHER_MS / 2);
    expect(world.sent.map(({ looks }) => looks)).toEqual([[look(1, detail), look(2)]]);
    expect(world.stored).toBeNull();
    await waits();
    expect(world.sent).toHaveLength(1);
  });

  it('does not wait when it is told not to', async () => {
    const queue = start();
    queue.keep(look(1), 1);
    queue.flush();
    await settled();
    expect(world.sent).toHaveLength(1);
  });

  it('sends 50 at a time, in order, and never two requests at once', async () => {
    world.answer = noSignal;
    const queue = start();
    for (let number = 1; number <= 70; number += 1) {
      queue.keep(look(number), 1);
    }
    await waits();
    world.sent = [];
    const arrive = onItsWay();
    queue.flush();
    queue.flush();
    await settled();
    expect(world.sent.map(({ ids }) => ids.length)).toEqual([50]);
    arrive();
    await settled();
    expect(world.sent.map(({ ids }) => [ids.length, ids[0]])).toEqual([
      [50, 'video-1'],
      [20, 'video-51'],
    ]);
  });

  it('keeps no more than 100, and drops the oldest', async () => {
    world.answer = noSignal;
    const queue = start();
    for (let number = 1; number <= 130; number += 1) {
      queue.keep(look(number), 1);
    }
    expect([keptIds().length, keptIds()[0], keptIds().at(-1)]).toEqual([100, 'video-31', 'video-130']);
  });
});

describe('without a signal', () => {
  it('keeps them over a restart, and only says anew when it sends', async () => {
    world.answer = noSignal;
    const queue = start();
    queue.keep(look(1, detail), 1);
    await waits();
    expect(world.sent).toHaveLength(1);
    // The phone's clock is put back by two hours. That is for the server to work out.
    vi.setSystemTime(START - 7_200_000);
    world.answer = async () => true;
    start();
    await settled();
    expect(world.sent.map(({ looks }) => looks)).toEqual([[look(1, detail)], [look(1, detail)]]);
    expect(world.sent.map(({ sentAt }) => sentAt)).toEqual([
      new Date(START + GATHER_MS).toISOString(),
      '2026-12-25T16:00:00.000Z',
    ]);
    expect(world.stored).toBeNull();
  });

  it('does not try again by itself, and never fails out loud', async () => {
    world.answer = noSignal;
    const queue = start();
    queue.keep(look(1), 1);
    await vi.advanceTimersByTimeAsync(GATHER_MS * 20);
    expect(world.sent).toHaveLength(1);
    queue.keep(look(2), 1);
    await waits();
    expect(world.sent[1].ids).toEqual(['video-1', 'video-2']);
  });

  it('keeps what they watch while the last request is on its way', async () => {
    const arrive = onItsWay();
    const queue = start();
    queue.keep(look(1), 1);
    await waits();
    queue.keep(look(2), 1);
    arrive();
    await settled();
    expect(world.sent.map(({ ids }) => ids)).toEqual([['video-1'], ['video-2']]);
  });
});

describe('another account', () => {
  it('never sends nor keeps what the one before watched, when the phone never said goodbye', async () => {
    world.answer = noSignal;
    const queue = start();
    queue.keep(look(1), 1);
    await waits();
    world.sent = [];
    Object.assign(world, { answer: async () => true, tokenOf: 'robin', generation: 2 });
    queue.setAccount('robin');
    await waits();
    expect([world.sent, world.stored]).toEqual([[], null]);
    // Back again, they start with nothing too.
    Object.assign(world, { tokenOf: 'alex', generation: 3 });
    queue.setAccount('alex');
    await waits();
    expect(world.sent).toEqual([]);
  });

  it('does not get them when the token changed hands before anybody said so', async () => {
    const queue = start();
    queue.keep(look(1), 1);
    world.tokenOf = 'robin';
    await waits();
    expect(world.sent).toEqual([]);
    // Nor what the last page has to say when it closes.
    world.generation = 2;
    queue.keep(look(2), 1);
    expect(keptIds()).toEqual(['video-1']);
  });

  it('gets no look that began under the one before', () => {
    const queue = start();
    Object.assign(world, { tokenOf: 'robin', generation: 2 });
    queue.setAccount('robin');
    queue.keep(look(1), 1);
    expect(world.stored).toBeNull();
  });

  it('stops the second half of a full queue when the account changes in between', async () => {
    world.answer = noSignal;
    const queue = start();
    for (let number = 1; number <= 80; number += 1) {
      queue.keep(look(number), 1);
    }
    await waits();
    world.sent = [];
    const arrive = onItsWay();
    queue.flush();
    await settled();
    Object.assign(world, { tokenOf: 'robin', generation: 2 });
    arrive();
    await settled();
    expect(world.sent).toHaveLength(1);
  });
});

describe('leaving the account', () => {
  it('takes everything off this phone, also what is on its way', async () => {
    const arrive = onItsWay();
    const queue = start();
    queue.keep(look(1), 1);
    await waits();
    queue.forget();
    expect(world.sent[0].signal.aborted).toBe(true);
    expect(world.stored).toBeNull();
    arrive();
    await settled();
    queue.keep(look(2), 1);
    await waits();
    expect([world.sent.length, world.stored]).toEqual([1, null]);
  });

  it('keeps nothing for somebody who is signed out', async () => {
    const queue = start(null);
    queue.keep(look(1), 1);
    await waits();
    expect([world.sent, world.stored]).toEqual([[], null]);
  });

  it('leaves what is stored alone until it is known who is signed in', async () => {
    world.answer = noSignal;
    start().keep(look(1), 1);
    world.answer = async () => true;
    const queue = start(null);
    queue.setAccount('alex');
    await settled();
    expect(world.sent.map(({ ids }) => ids)).toEqual([['video-1']]);
  });
});

describe('clearing', () => {
  it('while a request is on its way puts nothing back, whether that arrives or not', async () => {
    for (const ends of ['arrives', 'fails']) {
      let end = () => {};
      world.answer = () =>
        new Promise((resolve, reject) => {
          end = () => (ends === 'arrives' ? resolve(true) : reject(new Error('Aborted')));
        });
      const queue = start();
      queue.keep(look(1), 1);
      queue.keep(look(2), 1);
      await waits();
      const sent = world.sent.length;
      queue.empty();
      expect([world.sent.at(-1)?.signal.aborted, world.stored]).toEqual([true, null]);
      end();
      await waits();
      expect([world.sent.length, world.stored]).toEqual([sent, null]);
    }
  });

  it('leaves room for what they watch after it', async () => {
    const queue = start();
    queue.keep(look(1), 1);
    queue.empty();
    queue.keep(look(2), 1);
    await waits();
    expect(world.sent.map(({ ids }) => ids)).toEqual([['video-2']]);
  });
});

describe('the switch', () => {
  it('off empties it and keeps nothing more, also after a restart, until it is on again', async () => {
    const queue = start();
    queue.keep(look(1), 1);
    queue.setOff(true);
    queue.keep(look(2), 1);
    await waits();
    const later = start();
    expect(later.thinksItIsOff).toBe(true);
    later.keep(look(3), 1);
    await waits();
    expect(world.sent).toEqual([]);
    later.setOff(false);
    later.keep(look(4), 1);
    await waits();
    expect(world.sent.map(({ ids }) => ids)).toEqual([['video-4']]);
  });

  it('of one account says nothing about the next', () => {
    start().setOff(true);
    Object.assign(world, { tokenOf: 'robin', generation: 2 });
    expect(start('robin').thinksItIsOff).toBe(false);
  });
});

describe('how they watched', () => {
  it('stays on the phone when they do not allow analytics by the time it is sent', async () => {
    const queue = start();
    queue.keep(look(1, detail), 1);
    world.mayTell = 'no';
    await waits();
    expect(world.sent.map(({ looks }) => looks)).toEqual([[look(1)]]);
  });

  it('waits until it is known what they allow', async () => {
    world.mayTell = 'unknown';
    const queue = start();
    queue.keep(look(1, detail), 1);
    await waits();
    expect(world.sent).toEqual([]);
    world.mayTell = 'yes';
    queue.flush();
    await settled();
    expect(world.sent.map(({ looks }) => looks)).toEqual([[look(1, detail)]]);
  });

  it('goes with a No, and does not come back with a later Yes', async () => {
    world.answer = noSignal;
    const queue = start();
    queue.keep(look(1, detail), 1);
    queue.dropDetail();
    expect(world.stored).not.toContain('watchedMs');
    world.answer = async () => true;
    await waits();
    expect(world.sent.map(({ looks }) => looks)).toEqual([[look(1)]]);
  });
});

it('starts empty from anything it can not read', () => {
  for (const stored of ['', '{', '[]', '7', '{"account":"alex","looks":7}', '{"account":"alex","looks":[{"id":3}]}']) {
    world.stored = stored;
    start().keep(look(1), 1);
    expect(keptIds()).toEqual(['video-1']);
  }
});
