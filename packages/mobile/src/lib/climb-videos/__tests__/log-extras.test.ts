import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { server } = vi.hoisted(() => ({
  server: { asked: [] as unknown[], answer: [] as object[], error: null as Error | null },
}));
vi.mock('../../graphql/client', () => ({
  getHttpClient: () => ({
    request: async (_document: string, variables: { tickUuids: readonly string[] }) => {
      server.asked.push(variables.tickUuids);
      if (server.error) {
        throw server.error;
      }
      return { logExtras: server.answer };
    },
  }),
}));

import { askLogExtras } from '../ask-log-extras';
import { nextLogBatches } from '../log-batches';
import { createLogExtras, type LogExtras } from '../log-extras';
import { logExtrasRefusal, logUuidRefusal } from '../server-refuses';
import { videoLikes } from '../video-likes';
import { row } from './fixture';

const extras = (tickUuid: string, changes: Partial<LogExtras> = {}): LogExtras => ({
  tickUuid,
  likeCount: 0,
  viewerLiked: false,
  commentCount: 0,
  videoCount: 0,
  videos: [],
  audience: null,
  ...changes,
});

describe('what hangs on each log', () => {
  it('is told to the rows of that log only, and to nobody when nothing changed', () => {
    const store = createLogExtras();
    const heard: string[] = [];
    store.subscribe(['one'], () => heard.push('one'));
    const stop = store.subscribe(['two', 'three'], () => heard.push('two'));
    store.hear(['one', 'two'], [extras('one'), extras('two')], store.now());
    expect(heard).toEqual(['one', 'two']);
    const before = store.get('one');
    store.hear(['one', 'two'], [extras('one'), extras('two', { likeCount: 1 })], store.now());
    expect(heard).toEqual(['one', 'two', 'two']);
    expect(store.get('one')).toBe(before);
    stop();
    store.patch('two', { likeCount: 2 });
    expect(heard).toHaveLength(3);
  });

  it('is forgotten once the server leaves the log out: it can not be read any more', () => {
    const store = createLogExtras();
    store.hear(['one'], [extras('one', { videos: [row()], videoCount: 1 })], store.now());
    store.hear(['one'], [], store.now());
    expect(store.get('one')).toBeUndefined();
  });

  it('knows which logs there was an answer about, also when the answer was nothing', () => {
    const store = createLogExtras();
    const answered = vi.fn();
    const stop = store.onAnswer(answered);
    expect(store.wasHeard('one')).toBe(false);
    store.hear(['one', 'gone'], [extras('one')], store.now());
    expect([store.wasHeard('one'), store.wasHeard('gone'), store.wasHeard('two')]).toEqual([true, true, false]);
    expect(answered).toHaveBeenCalledOnce();
    stop();
    store.clear();
    store.hear(['two'], [], store.now());
    expect([store.wasHeard('one'), answered.mock.calls.length]).toEqual([false, 1]);
  });

  it('keeps a like of this phone over an answer that was already on its way, and takes the next one', () => {
    const store = createLogExtras();
    store.hear(['one'], [extras('one')], store.now());
    const askedAt = store.now();
    store.patch('one', { likeCount: 1, viewerLiked: true });
    store.hear(['one'], [extras('one', { commentCount: 4, videoCount: 1, videos: [row()] })], askedAt);
    expect(store.get('one')).toMatchObject({ likeCount: 1, viewerLiked: true, commentCount: 0, videoCount: 1 });
    store.hear(['one'], [extras('one', { likeCount: 7, commentCount: 4 })], store.now());
    expect(store.get('one')).toMatchObject({ likeCount: 7, commentCount: 4 });
  });

  it('is gone for the next account, and the rows hear about it', () => {
    const store = createLogExtras();
    store.hear(['one'], [extras('one')], store.now());
    const listener = vi.fn();
    store.subscribe(['one'], listener);
    store.clear();
    expect([store.get('one'), listener.mock.calls.length]).toEqual([undefined, 1]);
  });
});

describe('the logs that are asked about together', () => {
  it('are one batch for each page, and a page that was asked for stays as it was', () => {
    const first = nextLogBatches([], ['1', '2', '3'], 100);
    expect(first).toEqual([['1', '2', '3']]);
    const second = nextLogBatches(first, ['1', '2', '3', '4', '5'], 100);
    expect(second).toEqual([
      ['1', '2', '3'],
      ['4', '5'],
    ]);
    expect(second[0]).toBe(first[0]);
    // A new log on top, and one that was deleted.
    expect(nextLogBatches(second, ['0', '1', '3', '4', '5'], 100)).toEqual([['1', '2', '3'], ['4', '5'], ['0']]);
    expect(nextLogBatches(second, ['5', '4', '3', '2', '1'], 100)).toBe(second);
  });

  it('are never more than the server takes, and never a log that only this phone has', () => {
    expect(nextLogBatches([], ['1', 'temp-9', '2', '3'], 2)).toEqual([['1', '2'], ['3']]);
    expect(nextLogBatches([], ['temp-9'], 2)).toHaveLength(0);
  });

  it('are let go with the filter that hid them', () => {
    expect(nextLogBatches([['1', '2'], ['3']], ['3'], 100)).toEqual([['3']]);
  });
});

describe('asking the server', () => {
  beforeEach(() => {
    Object.assign(server, { asked: [], answer: [], error: null });
    videoLikes.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    logExtrasRefusal.forget();
    logUuidRefusal.forget();
  });

  it('tells the likes of the videos in the answer to every screen', async () => {
    await videoLikes.wish('send', true, { liked: false, count: 0 }, async () => ({ liked: true, count: 1 }));
    server.answer = [extras('one', { videos: [row({ id: 'send', likeCount: 3, viewerLiked: true })] })];
    await expect(askLogExtras(['one'])).resolves.toEqual(server.answer);
    expect(videoLikes.get('send')).toEqual({ liked: true, count: 3 });
  });

  it('gives up on an older server, and tries again only after a deploy had time to land', async () => {
    vi.useFakeTimers();
    server.error = new Error('Cannot query field "logExtras" on type "Query": {"response":{"status":400}}');
    await expect(askLogExtras(['one'])).resolves.toBeNull();
    await expect(askLogExtras(['two'])).resolves.toBeNull();
    expect(server.asked).toEqual([['one']]);
    // A climb's own videos are another question, that this server may well answer.
    expect(logUuidRefusal.isRefused()).toBe(false);
    vi.advanceTimersByTime(15 * 60_000);
    server.error = null;
    await expect(askLogExtras(['two'])).resolves.toEqual([]);
  });

  it('is an error like any other without a signal', async () => {
    server.error = new Error('Network request failed');
    await expect(askLogExtras(['one'])).rejects.toThrow('Network');
    await expect(askLogExtras(['one'])).rejects.toThrow('Network');
    expect(server.asked).toHaveLength(2);
  });
});
