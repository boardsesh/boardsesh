import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudDownloads } from '../cloud-downloads';
import type { Archive } from '../use-archive';
import { fakeOpenings } from './fake-opening';

const wifi = { type: 'wifi', details: null, isConnected: true };
const mobile = { type: 'cellular', details: null, isConnected: true };
const phone = vi.hoisted(() => ({
  /** What NetInfo heard last. */
  heard: {} as object,
  refresh: vi.fn(),
  goes: new Set<(state: string) => void>(),
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, goes: (state: string) => void) => {
      phone.goes.add(goes);
      return { remove: () => phone.goes.delete(goes) };
    },
  },
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: async () => phone.heard,
    refresh: phone.refresh,
    addEventListener: (hear: (network: object) => void) => {
      hear(phone.heard);
      return () => {};
    },
  },
}));

let openings: ReturnType<typeof fakeOpenings>;
let downloads: CloudDownloads;
let leaving: AbortController;
const flush = () => vi.advanceTimersByTimeAsync(0);
const appGoes = (state: string) => phone.goes.forEach((goes) => goes(state));
const asked = () => openings.asked.map(({ id }) => id);
const latest = (id: string) => openings.asked.filter((one) => one.id === id).at(-1)!;
const states = () => [...downloads.queue.current().items].map(([id, { state }]) => `${id} ${state}`);
const find = (...ids: string[]) => void downloads.find(ids, leaving.signal);
const says = async (id: string, isInCloud: boolean) => {
  if (isInCloud) {
    latest(id).fails('cloud');
  } else {
    latest(id).opens(`file:///${id}.mov`);
  }
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  phone.heard = wifi;
  phone.refresh.mockReset().mockImplementation(async () => phone.heard);
  openings = fakeOpenings();
  leaving = new AbortController();
  downloads = new CloudDownloads({ current: () => true, openVideo: openings.openVideo } as unknown as Archive);
});
afterEach(() => {
  leaving.abort();
  downloads.close();
  vi.useRealTimers();
});

describe('back in the app', () => {
  it('starts nothing on what the network was before they left', async () => {
    downloads.add(['a', 'b', 'c']);
    appGoes('background');
    latest('a').opens('file:///a.mov');
    await flush();
    const answer = Promise.withResolvers<object>();
    phone.refresh.mockReturnValueOnce(answer.promise);
    appGoes('active');
    await flush();
    expect(states()).toEqual(['a done', 'b fetching', 'c waiting']);
    answer.resolve(mobile);
    await flush();
    expect(states()).toEqual(['a done', 'b waiting', 'c waiting']);
    expect(asked()).toEqual(['a', 'b']);
  });

  it('carries on over Wi-Fi, but not when they left again before the phone answered', async () => {
    downloads.add(['a', 'b', 'c']);
    appGoes('background');
    latest('a').opens('file:///a.mov');
    await flush();
    const answer = Promise.withResolvers<object>();
    phone.refresh.mockReturnValueOnce(answer.promise);
    appGoes('active');
    appGoes('background');
    answer.resolve(wifi);
    await flush();
    expect(asked()).toEqual(['a', 'b']);
    appGoes('active');
    await flush();
    expect(asked()).toEqual(['a', 'b', 'c']);
  });

  it('starts nothing when the phone cannot say what it is on', async () => {
    downloads.add(['a', 'b', 'c']);
    appGoes('background');
    latest('a').opens('file:///a.mov');
    await flush();
    phone.refresh.mockRejectedValueOnce(new Error('no answer'));
    appGoes('active');
    await flush();
    expect(states()).toEqual(['a done', 'b fetching', 'c waiting']);
  });
});

describe('which videos are only in iCloud', () => {
  it('asks about the ones on screen first', async () => {
    const leave = downloads.see('c');
    find('a', 'b', 'c', 'd');
    await flush();
    expect(asked()).toEqual(['c']);
    leave();
    downloads.see('d');
    await says('c', true);
    await says('d', false);
    await says('a', false);
    expect(asked()).toEqual(['c', 'd', 'a', 'b']);
    expect([...downloads.cloudOnly()]).toEqual(['c']);
  });

  it('only asks again about those that were in iCloud when they come back, and about the others after a while', async () => {
    find('a', 'b');
    await flush();
    await says('a', true);
    await says('b', false);
    appGoes('background');
    appGoes('active');
    find('a', 'b');
    await flush();
    expect(asked()).toEqual(['a', 'b', 'a']);
    await says('a', false);
    vi.advanceTimersByTime(10 * 60 * 1000);
    find('a', 'b');
    await flush();
    expect(asked()).toEqual(['a', 'b', 'a', 'a']);
  });

  it('goes on after a few seconds when Photos says nothing, and lets go of that one', async () => {
    find('a', 'b');
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(asked()).toEqual(['a', 'b']);
    expect(latest('a').release).toHaveBeenCalledTimes(1);
    expect(downloads.cloudOnly().size).toBe(0);
  });

  it('lets go at once when they leave the list, and the next list gets its turn', async () => {
    find('a', 'b');
    await flush();
    leaving.abort();
    leaving = new AbortController();
    find('c');
    await flush();
    expect(latest('a').release).toHaveBeenCalledTimes(1);
    expect(asked()).toEqual(['a', 'c']);
  });

  it('still answers the next list after one question that went wrong', async () => {
    openings.openVideo.mockImplementationOnce(() => {
      throw new Error('closed');
    });
    find('a');
    find('b');
    await flush();
    expect(asked()).toEqual(['b']);
  });
});

describe('every video of a list', () => {
  it('stays one run while more are looked for, also when the first is in already', async () => {
    downloads.gather('list', ['a', 'b', 'c'], false);
    await flush();
    await says('a', true);
    expect(asked()).toEqual(['a', 'a', 'b']);
    openings.asked[1].opens('file:///a.mov');
    await flush();
    await says('b', false);
    openings.asked[3].fails('cloud');
    await flush();
    expect(states()).toEqual(['a done', 'c fetching']);
    expect(downloads.isGathering('list')).toBe(false);
  });

  it('uses mobile data for all of the batch after a yes in the middle, and for nothing else', async () => {
    phone.heard = mobile;
    downloads.add(['other']);
    downloads.gather('list', ['a', 'b'], false);
    await flush();
    await says('a', true);
    expect(states()).toEqual(['other waiting', 'a waiting']);
    downloads.allowData('list', ['a', 'b']);
    expect(states()).toEqual(['other waiting', 'a fetching']);
    await says('b', true);
    expect(states()).toEqual(['other waiting', 'a fetching', 'b fetching']);
  });

  it('looks for no more once the phone is full', async () => {
    downloads.gather('list', ['a', 'b', 'c'], false);
    await flush();
    await says('a', true);
    openings.asked[1].fails('full');
    await flush();
    await says('b', true);
    expect(asked()).toEqual(['a', 'a', 'b']);
    expect(states()).toEqual(['a failed']);
  });

  it('stops every list and every single one at once, and keeps what is in or failed', async () => {
    downloads.add(['in', 'broken']);
    latest('in').opens('file:///in.mov');
    latest('broken').fails('gone');
    downloads.add(['one', 'two', 'three']);
    await flush();
    downloads.gather('list', ['a', 'b'], false);
    downloads.gather('other', ['c'], false);
    await flush();
    expect(states()).toEqual(['in done', 'broken failed', 'one fetching', 'two fetching', 'three waiting']);
    const askedBefore = asked();
    downloads.stopAll();
    await flush();
    expect(states()).toEqual(['in done', 'broken failed']);
    expect(downloads.isGathering('list') || downloads.isGathering('other')).toBe(false);
    expect(downloads.queue.isOpen()).toBe(false);
    expect(latest('one').release).toHaveBeenCalledTimes(1);
    expect(latest('two').release).toHaveBeenCalledTimes(1);
    // Nobody asks about the rest of the lists, and the next one starts as usual.
    expect(asked()).toEqual(askedBefore);
    downloads.add(['next']);
    expect(states()).toEqual(['next fetching']);
  });

  it('stops with the account', async () => {
    downloads.gather('list', ['a', 'b'], false);
    await flush();
    downloads.close();
    await flush();
    expect(asked()).toEqual(['a']);
    expect(latest('a').release).toHaveBeenCalled();
  });
});

describe('one that the phone did not keep', () => {
  it('may be fetched again once', async () => {
    downloads.add(['a']);
    await says('a', false);
    expect(await downloads.mayFetchAgain('a')).toBe(true);
    expect(await downloads.mayFetchAgain('a')).toBe(false);
  });

  it('stays off mobile data without a yes, and may still come over Wi-Fi', async () => {
    downloads.add(['a']);
    await says('a', false);
    phone.heard = mobile;
    expect(await downloads.mayFetchAgain('a')).toBe(false);
    phone.heard = wifi;
    expect(await downloads.mayFetchAgain('a')).toBe(true);
  });
});
