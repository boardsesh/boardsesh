// @vitest-environment jsdom
import { cleanup, render, type RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Watch = { label: string; onPress: () => void };
const { phone, queue } = vi.hoisted(() => ({
  phone: {
    segments: ['(tabs)', 'profile'],
    toasts: [] as [string, string, Watch][],
    opened: vi.fn(),
    noLog: [] as string[],
    now: 0,
  },
  queue: { views: [] as unknown[], listeners: new Set<() => void>() },
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('expo-router', () => ({ useSegments: () => phone.segments }));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('../../../lib/clock', () => ({ nowMs: () => phone.now }));
vi.mock('../../../lib/graphql/content-audience', () => ({
  contentAudience: async (_type: string, id: string) => {
    if (id === 'unheard') {
      throw new Error('Network request failed');
    }
    return phone.noLog.includes(id) ? { audience: 'only_me', canEdit: false } : { audience: 'only_me', canEdit: true };
  },
}));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: {
    subscribe: (listener: () => void) => {
      queue.listeners.add(listener);
      return () => queue.listeners.delete(listener);
    },
  },
  postViews: { all: () => queue.views },
}));
vi.mock('../../../providers/toast-provider', () => {
  const toast = {
    showToast: (words: string, kind: string, _ms: undefined, action: Watch) => phone.toasts.push([words, kind, action]),
  };
  return { useToast: () => toast };
});
vi.mock('../../video-player/open-video', () => ({ openVideo: phone.opened }));

import { post, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import type { PostStatus } from '../../../lib/video-post/post-queue';
import { markNoticed, takeNoticed } from '../../../lib/video-post/noticed-posts';
import { PostedToast } from '../PostedToast';
import { appGoes, resetNative } from './fake-native';

const LIVE: PostStatus = { kind: 'live' };
const DROPPED: PostStatus = { kind: 'failed', reason: 'kept-dropping', canTryAgain: true };
const queueHas = async (stages: Record<string, PostStatus>) => {
  queue.views = Object.entries(stages).map(([id, status]) => post({ id, status }));
  queue.listeners.forEach((tell) => tell());
  // Who can watch them is asked first.
  await new Promise((resolve) => setTimeout(resolve));
};
let page: RenderResult;
const goTo = async (segments: string[]) => {
  phone.segments = segments;
  page.rerender(<PostedToast owner="alex" />);
  await new Promise((resolve) => setTimeout(resolve));
};
const appIs = async (phase: 'active' | 'background') => {
  appGoes(phase);
  await new Promise((resolve) => setTimeout(resolve));
};
const said = () => phone.toasts.map(([words, kind]) => [words, kind]);

beforeEach(async () => {
  resetNative();
  Object.assign(phone, { segments: ['(tabs)', 'profile'], toasts: [], noLog: [], now: 1_000 });
  phone.opened.mockClear();
  await queueHas({});
  page = render(<PostedToast owner="alex" />);
});
afterEach(cleanup);

it('says it once for all of them, when the last one is up, and opens them', async () => {
  await queueHas({ a: UPLOADING, b: UPLOADING, c: UPLOADING });
  await queueHas({ a: LIVE, b: UPLOADING, c: UPLOADING });
  await queueHas({ a: LIVE, b: LIVE, c: UPLOADING });
  expect(phone.toasts).toEqual([]);
  await queueHas({ a: LIVE, b: LIVE, c: LIVE });
  await queueHas({ a: LIVE, c: LIVE });
  expect(said()).toEqual([['3 videos are up', 'success']]);
  const [, , { label, onPress }] = phone.toasts[0];
  expect(label).toBe('Watch');
  onPress();
  const { video, list } = phone.opened.mock.calls[0][0];
  expect([video.id, list.videos.map(({ id }: { id: string }) => id), list.from]).toEqual([
    'c',
    ['c', 'b', 'a'],
    { kind: 'climber', userId: 'alex' },
  ]);
});

it('says one in the singular, and nothing about one that failed', async () => {
  await queueHas({ a: UPLOADING });
  await queueHas({ a: DROPPED });
  expect(phone.toasts).toEqual([]);
  await queueHas({ a: DROPPED, b: UPLOADING });
  await queueHas({ a: DROPPED, b: LIVE });
  expect(said()).toEqual([['Your video is up', 'success']]);
});

it('never says that one is up that only they can watch, for want of its log', async () => {
  phone.noLog = ['a'];
  await queueHas({ a: UPLOADING, unheard: UPLOADING });
  await queueHas({ a: LIVE, unheard: LIVE });
  expect(said()).toEqual([['Only you can watch your video. Its log isn’t saved yet.', 'warning']]);
  phone.toasts[0][2].onPress();
  expect(phone.opened.mock.calls[0][0].video.id).toBe('a');
});

it.each([
  ['play', 29_000, 1],
  ['video', 29_000, 1],
  ['post-video', 31_000, 0],
])('waits under /%s, where nobody would see it, and comes after %d ms: %d', async (cover, ms, count) => {
  await goTo([cover]);
  await queueHas({ a: UPLOADING });
  await queueHas({ a: LIVE });
  expect(phone.toasts).toEqual([]);
  phone.now += ms;
  await goTo(['(tabs)', 'climbs']);
  await goTo(['(tabs)', 'profile']);
  expect(phone.toasts).toHaveLength(count);
});

it.each([
  [59_000, 1],
  [61_000, 0],
])('waits while they are in another app, and comes after %d ms: %d', async (ms, count) => {
  await appIs('background');
  await queueHas({ a: UPLOADING });
  await queueHas({ a: LIVE });
  expect(phone.toasts).toEqual([]);
  phone.now += ms;
  await appIs('active');
  await appIs('background');
  await appIs('active');
  expect(phone.toasts).toHaveLength(count);
});

it('leaves it to the message on the phone that told them while they were away', async () => {
  await appIs('background');
  await queueHas({ a: UPLOADING, b: UPLOADING });
  await queueHas({ a: LIVE, b: LIVE });
  markNoticed(['a', 'b']);
  await appIs('active');
  expect(phone.toasts).toEqual([]);
  // That counts once: the next run says it again.
  await queueHas({ a: LIVE, b: LIVE, c: UPLOADING });
  await queueHas({ a: LIVE, b: LIVE, c: LIVE });
  expect(said()).toEqual([['Your video is up', 'success']]);
});

it('still says once that only they can watch one the message on the phone called up', async () => {
  phone.noLog = ['a'];
  await appIs('background');
  await queueHas({ a: UPLOADING, b: UPLOADING });
  await queueHas({ a: LIVE, b: LIVE });
  markNoticed(['a', 'b']);
  await appIs('active');
  expect(said()).toEqual([['Only you can watch your video. Its log isn’t saved yet.', 'warning']]);
  await appIs('background');
  await appIs('active');
  expect(phone.toasts).toHaveLength(1);
});

it.each([
  [['a'], [['Only you can watch your video. Its log isn’t saved yet.', 'warning']]],
  [[], []],
])('after the message, still warns on a return minutes later when only they can watch: %j', async (noLog, toasts) => {
  phone.noLog = noLog;
  await appIs('background');
  await queueHas({ a: UPLOADING });
  await queueHas({ a: LIVE });
  markNoticed(['a']);
  phone.now += 120_000;
  await appIs('active');
  expect(said()).toEqual(toasts);
  // The message counted once: the same id is not taken as told about again.
  expect(takeNoticed(['a'])).toBe(false);
});
