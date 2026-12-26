// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PostView } from '../../../lib/video-post/post-views';

const { queue } = vi.hoisted(() => ({
  queue: { posts: new Map<string, PostView>(), listeners: new Set<() => void>() },
}));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: vi.fn() }));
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
import { useIsPosted } from '../use-post-fates';

const posted = (...ids: (string | null)[]) => renderHook(() => useIsPosted(ids)).result;
const isGone = (id: string) => act(() => postFates.hear([myRow({ id, state: 'REMOVED' })]));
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
