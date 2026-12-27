// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostStatus } from '../../../lib/video-post/post-queue';
import type { PostView } from '../../../lib/video-post/post-views';
import { POST_FAILURES } from '../../../lib/video-post/video-post';

const { queue } = vi.hoisted(() => ({ queue: { posts: [] as PostView[] } }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  useVideoPost: (id: string) => queue.posts.find((post) => post.id === id) ?? null,
  useVideoPosts: () => queue.posts,
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);

import { useFollowedPost } from '../use-followed-post';
import { useSentWords } from '../use-sent-words';

const UPLOADING: PostStatus = { kind: 'uploading', safeToLeave: true, pausedWhileAway: false };
const post = (id: string, status: PostStatus, changes: Partial<PostView> = {}) =>
  ({ id, status, percent: 5, clipMs: 19_000, bytes: 100, uri: `kept/${id}`, ...changes }) as PostView;
const follow = () => renderHook(() => useFollowedPost('one', { boardName: 'kilter', uuid: 'abc' }));

beforeEach(() => {
  queue.posts = [];
});
afterEach(cleanup);

describe('useFollowedPost', () => {
  it('is nothing until the queue has it, whatever else goes to this climb', () => {
    queue.posts = [post('other', UPLOADING)];
    const { result, rerender } = follow();
    expect(result.current.post).toBeNull();
    queue.posts = [post('other', UPLOADING), post('one', { kind: 'queued' })];
    rerender();
    expect(result.current.post?.id).toBe('one');
  });

  it('still says it is live once the queue has forgotten it', () => {
    queue.posts = [post('one', { kind: 'live' })];
    const { result, rerender } = follow();
    // Another video on the same climb is not this one.
    queue.posts = [post('other', UPLOADING)];
    rerender();
    expect(result.current.post).toMatchObject({ id: 'one', status: { kind: 'live' } });
  });

  it('goes along when the upload starts over by itself under a new id', () => {
    queue.posts = [post('one', UPLOADING)];
    const { result, rerender } = follow();
    // The other one is the same clip, posted twice.
    queue.posts = [post('other', UPLOADING), post('two', UPLOADING, { uri: 'kept/one' })];
    rerender();
    expect(result.current.post?.id).toBe('two');
    queue.posts = [post('two', { kind: 'live' })];
    rerender();
    expect(result.current.post?.status).toEqual({ kind: 'live' });
  });

  it('goes along with Try again', () => {
    queue.posts = [post('one', { kind: 'failed', reason: 'expired', canTryAgain: true })];
    const { result, rerender } = follow();
    queue.posts = [post('two', { kind: 'queued' })];
    act(() => result.current.follow('two'));
    rerender();
    expect(result.current.post).toMatchObject({ id: 'two', status: { kind: 'queued' } });
  });
});

describe('useSentWords', () => {
  const said = (status: PostStatus, percent = 62) => renderHook(() => useSentWords({ status, percent })).result.current;
  const say = (status: PostStatus, percent?: number) => {
    const words = said(status, percent);
    if (!words) {
      throw new Error('Nothing was said');
    }
    return words;
  };

  it('says in a few words where it is', () => {
    expect(say({ kind: 'preparing' }).line).toBe('Making a copy to post. Keep Boardsesh open.');
    expect(say(UPLOADING)).toMatchObject({ line: 'Uploading, 62%.', note: null });
    expect(say({ kind: 'almost-live' }).line).toBe('Getting it ready.');
    expect(say({ kind: 'mobile-data-question' }).line).toBe('Use mobile data?');
    expect(say({ kind: 'waiting-for-signal' }).line).toBe(
      'Waiting for signal. Open Boardsesh when you’re back online.',
    );
  });

  it('never reads a percentage out loud, so it speaks up only when something changes', () => {
    expect(say(UPLOADING, 62).spoken).toBe(say(UPLOADING, 63).spoken);
    expect(say(UPLOADING).spoken).not.toMatch(/\d/);
  });

  it('has words for every state until it is there, and none after that', () => {
    const before: PostStatus[] = [
      { kind: 'preparing' },
      { kind: 'queued' },
      { kind: 'waiting-for-signal' },
      { kind: 'mobile-data-question' },
      { kind: 'waiting-for-wifi' },
      UPLOADING,
      { kind: 'paused' },
      { kind: 'almost-live' },
      ...POST_FAILURES.map((reason): PostStatus => ({ kind: 'failed', reason, canTryAgain: false })),
    ];
    for (const status of before) {
      const { line, spoken } = say(status);
      expect([line, spoken].join(' '), JSON.stringify(status)).not.toMatch(/Posted|on the climb/);
      // Every state has words of its own, never a bare key.
      expect(line).not.toMatch(/^(sent|post)\./);
    }
    expect(said({ kind: 'live' })).toBeNull();
  });

  it('explains a pause, and warns before one', () => {
    expect(say({ kind: 'uploading', safeToLeave: false, pausedWhileAway: true }).note).toBe(
      'Paused while you were away. Carrying on.',
    );
    expect(say({ kind: 'uploading', safeToLeave: false, pausedWhileAway: false }).note).toBe(
      'It pauses while you’re in another app.',
    );
  });

  it('says why one failed, with the words it came with when it never got into the queue', () => {
    expect(say({ kind: 'failed', reason: 'phone-full', canTryAgain: true })).toMatchObject({
      line: 'This phone is full. Free up some space and try again.',
      spoken: 'Didn’t post. This phone is full. Free up some space and try again.',
    });
    const words = 'Your log didn’t save.';
    expect(say({ kind: 'failed', reason: 'not-queued', words, canTryAgain: true }).line).toBe(words);
    expect(say({ kind: 'failed', reason: 'not-queued', words: '', canTryAgain: true }).line).toBeTruthy();
  });

  it('says one that was deleted on another phone is just that, because it may well have posted', () => {
    expect(say({ kind: 'failed', reason: 'removed', canTryAgain: false })).toMatchObject({
      line: 'This video was deleted.',
      spoken: 'This video was deleted.',
    });
  });
});
