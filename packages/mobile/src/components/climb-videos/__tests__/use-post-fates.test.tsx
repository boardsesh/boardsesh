// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { focusManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostView } from '../../../lib/video-post/post-views';

const { queue, askOwnPost } = vi.hoisted(() => ({
  askOwnPost: vi.fn(async (_id: string): Promise<unknown> => undefined),
  queue: { posts: new Map<string, PostView>(), listeners: new Set<() => void>() },
}));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: {
    subscribe: (listener: () => void) => {
      queue.listeners.add(listener);
      return () => void queue.listeners.delete(listener);
    },
  },
  postViews: { byId: (id: string) => queue.posts.get(id) ?? null },
}));

import { myRow, post } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { useIsPosted, usePostFates } from '../use-post-fates';

const posted = (...ids: (string | null)[]) => renderHook(() => useIsPosted(ids)).result;
const isGone = (id: string) => act(() => postFates.hear([myRow({ id, state: 'REMOVED' })]));
const MINUTE = 60_000;
const queued = (id: string, status: PostView['status']) =>
  act(() => {
    queue.posts.set(id, post({ id, status }));
    queue.listeners.forEach((listener) => listener());
  });

afterEach(() => {
  cleanup();
  goneVideos.clear();
  postFates.clear();
  queue.posts.clear();
});

describe('whether a saved attempt is marked as posted', () => {
  it('is what the attempt remembers, as long as nobody knows better', () => {
    expect([posted('send').current, posted(null).current]).toEqual([true, false]);
  });

  it('goes off as soon as the post is known to be gone', () => {
    const [deletedHere, deletedElsewhere, takenOut] = ['a', 'b', 'c'].map((id) => posted(id));
    act(() => goneVideos.hide(['a']));
    isGone('b');
    queued('c', { kind: 'failed', reason: 'removed' } as PostView['status']);
    expect([deletedHere.current, deletedElsewhere.current, takenOut.current]).toEqual([false, false, false]);
  });

  it('stays on while this phone is sending that one again', () => {
    isGone('send');
    const result = posted('send');
    expect(result.current).toBe(false);
    queued('send', { kind: 'uploading', safeToLeave: true, pausedWhileAway: false });
    expect(result.current).toBe(true);
  });

  it('is on for a few of them when one still is', () => {
    isGone('a');
    expect([posted('a', 'b', null).current, posted('a', null).current]).toEqual([true, false]);
  });
});

describe('asking what became of a post', () => {
  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const comesBack = () =>
    act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
  const listComesIn = () => act(async () => postFates.hear([]));
  const wants = (...ids: string[]) => renderHook(() => usePostFates(ids, true)).result;

  beforeEach(() => {
    vi.useFakeTimers();
    askOwnPost.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  });

  it.each([
    ['the app comes back', comesBack],
    ['a list comes in', listComesIn],
  ])('that failed is tried again when %s, and then no more for a quarter of an hour', async (_, happens) => {
    askOwnPost.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(myRow({ id: 'send', logUuid: 'one' }));
    const result = wants('send');
    await later(0);
    await later(MINUTE);
    expect([askOwnPost.mock.calls.length, result.current]).toEqual([1, []]);
    await happens();
    await later(0);
    expect(result.current).toMatchObject([{ id: 'send', kind: 'there' }]);
    await later(15 * MINUTE - 1);
    await happens();
    expect(askOwnPost).toHaveBeenCalledTimes(2);
    await later(1);
    await happens();
    expect(askOwnPost).toHaveBeenCalledTimes(3);
  });

  it('waits for this phone to have sent it, and leaves out what was just deleted here', async () => {
    queued('send', { kind: 'uploading', safeToLeave: true, pausedWhileAway: false });
    goneVideos.hide(['deleted']);
    wants('send', 'deleted');
    await listComesIn();
    expect(askOwnPost).not.toHaveBeenCalled();
    queued('send', { kind: 'live' });
    await later(0);
    expect(askOwnPost.mock.calls).toEqual([['send']]);
  });

  it('stops with the last row that wants to know', async () => {
    const { unmount } = renderHook(() => usePostFates(['send'], true));
    unmount();
    await later(MINUTE);
    await comesBack();
    await listComesIn();
    expect(askOwnPost).toHaveBeenCalledTimes(1);
  });
});
