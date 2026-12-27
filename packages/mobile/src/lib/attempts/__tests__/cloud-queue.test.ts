import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudQueue, type CloudNetwork } from '../cloud-queue';
import { fakeOpenings } from './fake-opening';

let openings: ReturnType<typeof fakeOpenings>;
let network: CloudNetwork;
let queue: CloudQueue;
const onDone = vi.fn();

const settled = () => new Promise((done) => setTimeout(done, 0));
const states = () => [...queue.current().items].map(([id, item]) => `${id} ${item.state}`);
const holdOf = (id: string) => {
  const item = queue.current().items.get(id);
  return item?.state === 'waiting' ? item.hold : undefined;
};
const asked = () => openings.asked.map(({ id }) => id);
const latest = (id: string) => openings.asked.filter((one) => one.id === id).at(-1)!;
const lands = async (id: string) => {
  latest(id).opens(`file:///${id}.mov`);
  await settled();
};
const breaks = async (id: string, code: Parameters<ReturnType<typeof latest>['fails']>[0]) => {
  latest(id).fails(code);
  await settled();
};
const goes = (next: CloudNetwork) => {
  network = next;
  queue.setNetwork(next);
};

beforeEach(() => {
  onDone.mockClear();
  openings = fakeOpenings();
  network = 'free';
  queue = new CloudQueue({
    open: (id) => openings.openVideo(id, { network: true }),
    network: async () => network,
    onDone,
  });
  queue.setNetwork('free');
});

describe('videos on their way out of iCloud', () => {
  it('come two at a time, in the order they were asked for', async () => {
    queue.add(['a', 'b', 'c', 'd']);
    expect(asked()).toEqual(['a', 'b']);
    expect(states()).toEqual(['a fetching', 'b fetching', 'c waiting', 'd waiting']);
    await lands('b');
    expect(asked()).toEqual(['a', 'b', 'c']);
    await lands('a');
    await lands('c');
    await lands('d');
    expect(states()).toEqual(['a done', 'b done', 'c done', 'd done']);
    expect(onDone.mock.calls.map(([id]) => id)).toEqual(['b', 'a', 'c', 'd']);
    // The phone has them now, so nobody holds on to them.
    expect(openings.asked.map(({ release }) => release.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });

  it('are only fetched once, however often they are asked for', async () => {
    queue.add(['a', 'a', 'b']);
    queue.add(['b', 'a', 'c']);
    expect(states()).toEqual(['a fetching', 'b fetching', 'c waiting']);
    expect(asked()).toEqual(['a', 'b']);
  });

  it('say how far each of them is', () => {
    queue.add(['a', 'b']);
    latest('b').progress(0.4);
    expect(queue.current().items.get('a')).toEqual({ state: 'fetching', fraction: null });
    expect(queue.current().items.get('b')).toEqual({ state: 'fetching', fraction: 0.4 });
  });

  it('go on without one that fails, which can be asked for again', async () => {
    queue.add(['a', 'b', 'c']);
    await breaks('a', 'unreadable');
    expect(states()).toEqual(['a failed', 'b fetching', 'c fetching']);
    expect(queue.current().items.get('a')).toEqual({ state: 'failed', code: 'unreadable' });
    queue.add(['a']);
    expect(states()).toEqual(['b fetching', 'c fetching', 'a waiting']);
  });

  it('stop together when the phone is full, and what was nearly in may still finish', async () => {
    queue.add(['a', 'b', 'c', 'd']);
    await breaks('a', 'full');
    expect(states()).toEqual(['a failed', 'b fetching', 'c failed', 'd failed']);
    expect(queue.current().items.get('d')).toEqual({ state: 'failed', code: 'full' });
    await lands('b');
    expect([states(), asked()]).toEqual([
      ['a failed', 'b done', 'c failed', 'd failed'],
      ['a', 'b'],
    ]);
  });

  it('let the one that they are looking at go first, without stopping any', async () => {
    queue.add(['a', 'b', 'c', 'd', 'e']);
    queue.add(['e'], { first: true });
    expect(asked()).toEqual(['a', 'b']);
    await lands('a');
    expect(asked()).toEqual(['a', 'b', 'e']);
    queue.putFirst(['d', 'b', 'nobody asked for this']);
    await lands('b');
    expect(asked()).toEqual(['a', 'b', 'e', 'd']);
    await lands('e');
    expect(asked()).toEqual(['a', 'b', 'e', 'd', 'c']);
  });

  it('make room when one is cancelled halfway, and nothing is heard from it after that', async () => {
    queue.add(['a', 'b', 'c']);
    const stopped = latest('a');
    queue.cancel('a');
    expect(stopped.release).toHaveBeenCalledTimes(1);
    expect(states()).toEqual(['b fetching', 'c fetching']);
    stopped.progress(0.9);
    stopped.opens('file:///a.mov');
    await settled();
    expect(states()).toEqual(['b fetching', 'c fetching']);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('all stop at once', () => {
    queue.add(['a', 'b', 'c']);
    queue.cancelAll();
    expect([states(), asked()]).toEqual([[], ['a', 'b']]);
    expect(openings.asked.every(({ release }) => release.mock.calls.length === 1)).toBe(true);
  });

  it('start a new count once the last ones are in', async () => {
    queue.add(['a']);
    await lands('a');
    queue.add(['b']);
    expect(states()).toEqual(['b fetching']);
  });

  it('stop with the account, and nothing starts after that', () => {
    queue.add(['a', 'b', 'c']);
    queue.close();
    queue.add(['d']);
    queue.setNetwork('data');
    queue.setNetwork('free');
    expect([states(), asked()]).toEqual([[], ['a', 'b']]);
  });
});

describe('without Wi-Fi', () => {
  it('wait for the signal, and carry on in the same order', () => {
    queue.add(['a', 'b', 'c']);
    goes('offline');
    expect([states(), holdOf('a'), holdOf('c')]).toEqual([
      ['a waiting', 'b waiting', 'c waiting'],
      'offline',
      'offline',
    ]);
    expect(latest('a').release).toHaveBeenCalledTimes(1);
    goes('free');
    expect([states(), holdOf('c')]).toEqual([['a fetching', 'b fetching', 'c waiting'], null]);
  });

  it('never start on mobile data by themselves, and stop when the phone goes over to it', () => {
    goes('data');
    queue.add(['a']);
    expect([asked(), holdOf('a')]).toEqual([[], 'data']);
    goes('free');
    expect(states()).toEqual(['a fetching']);
    goes('data');
    expect([states(), holdOf('a')]).toEqual([['a waiting'], 'data']);
  });

  it('use mobile data after a yes, until that video is in', async () => {
    goes('data');
    queue.add(['a', 'b'], { mayUseData: true });
    expect(states()).toEqual(['a fetching', 'b fetching']);
    await lands('a');
    await lands('b');
    expect(onDone.mock.calls).toEqual([
      ['a', true],
      ['b', true],
    ]);
    queue.add(['a', 'c']);
    expect([states(), holdOf('a'), holdOf('c')]).toEqual([['a waiting', 'c waiting'], 'data', 'data']);
  });

  it('keep the rest of the batch off mobile data after a yes for one of them', async () => {
    queue.add(['a', 'b', 'c', 'd']);
    goes('data');
    queue.add(['c'], { mayUseData: true, first: true });
    expect(states()).toEqual(['c fetching', 'a waiting', 'b waiting', 'd waiting']);
    await lands('c');
    expect(asked()).toEqual(['a', 'b', 'c']);
    expect(['a', 'b', 'd'].map(holdOf)).toEqual(['data', 'data', 'data']);
    expect(onDone.mock.calls).toEqual([['c', true]]);
  });

  it('pause a batch that was started on Wi-Fi, also when one of them was allowed before', async () => {
    goes('data');
    queue.add(['a'], { mayUseData: true });
    goes('free');
    queue.add(['a', 'b', 'c']);
    expect(states()).toEqual(['a fetching', 'b fetching', 'c waiting']);
    goes('data');
    expect([states(), holdOf('b'), holdOf('c')]).toEqual([['a fetching', 'b waiting', 'c waiting'], 'data', 'data']);
    expect(latest('b').release).toHaveBeenCalledTimes(1);
    await lands('a');
    expect(asked()).toEqual(['a', 'b']);
  });

  it('forget a yes for one that they cancelled', () => {
    goes('data');
    queue.add(['a'], { mayUseData: true });
    queue.cancel('a');
    queue.add(['a']);
    expect(holdOf('a')).toBe('data');
  });

  it('start nothing between two networks, and let what is on its way finish', () => {
    queue.add(['a']);
    goes('unknown');
    queue.add(['b']);
    expect(states()).toEqual(['a fetching', 'b waiting']);
  });

  it('do not blame a video for a signal that went before the phone said so', async () => {
    queue.add(['a']);
    network = 'offline';
    await breaks('a', 'offline');
    expect([states(), holdOf('a')]).toEqual([['a waiting'], 'offline']);
    goes('free');
    expect(states()).toEqual(['a fetching']);
  });

  it('say that iCloud did not bring one while the phone is online', async () => {
    queue.add(['a']);
    await breaks('a', 'offline');
    expect(queue.current().items.get('a')).toEqual({ state: 'failed', code: 'offline' });
  });
});

describe('while they are in another app', () => {
  it('start nothing new, and carry on when they are back', async () => {
    queue.add(['a', 'b', 'c']);
    queue.setAway(true);
    await lands('a');
    expect(states()).toEqual(['a done', 'b fetching', 'c waiting']);
    queue.setAway(false);
    expect(states()).toEqual(['a done', 'b fetching', 'c fetching']);
  });

  it('try one again that iOS stopped, but only once for each time they were away', async () => {
    queue.add(['a']);
    queue.setAway(true);
    await breaks('a', 'unreadable');
    expect(states()).toEqual(['a waiting']);
    queue.setAway(false);
    expect(asked()).toEqual(['a', 'a']);
    await breaks('a', 'unreadable');
    expect(states()).toEqual(['a failed']);
  });
});
