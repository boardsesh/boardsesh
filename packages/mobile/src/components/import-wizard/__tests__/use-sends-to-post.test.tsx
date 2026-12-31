// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { PostView } from '../../../lib/video-post/post-views';

const app = vi.hoisted(() => ({
  read: vi.fn(),
  posting: new Set<string>(),
  heard: new Set<() => void>(),
  queue: new Map<string, PostView>(),
  askOwnPost: vi.fn(),
}));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: app.askOwnPost }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../lib/attempts/playable-attempts', () => ({ playableAttempts: app.read }));
vi.mock('../../../lib/attempts/session-videos', () => ({}));
vi.mock('../../../lib/video-post/posted-sends', () => ({ sendSlot: ({ climb }: { climb: string }) => climb }));
vi.mock('../../../lib/video-post/send-batch', () => ({
  eligibleSend: ({ outcome, postId }: { outcome: string; postId: string | null }) => outcome === 'send' && !postId,
}));
vi.mock('../../../lib/video-post/video-posts', () => ({
  postViews: { byId: (id: string) => app.queue.get(id) ?? null },
  videoPosts: {
    isPosting: (id: string) => app.posting.has(id),
    subscribe: (listener: () => void) => {
      app.heard.add(listener);
      return () => app.heard.delete(listener);
    },
  },
}));
vi.mock('../../video-post/open-post-video', () => ({ openPostSends: vi.fn() }));
vi.mock('../../video-post/use-can-post-saved', () => ({ useCanPostSaved: () => true }));

import { myRow, post } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { useSendsToPost } from '../use-sends-to-post';

const archive = { current: () => true, run: (work: () => unknown) => work() } as unknown as Archive;
const send = (id: string, climb = 'one', postId: string | null = null) => ({ id, climb, outcome: 'send', postId });
type Page = { videoIds: readonly string[] | null; waiting?: { id: string }[]; isShown?: boolean };
const open = (first: Page) =>
  renderHook(
    ({ videoIds, waiting = [], isShown = true }: Page) => useSendsToPost({ archive, videoIds, waiting, isShown }),
    {
      initialProps: first,
    },
  );
beforeEach(() => {
  app.posting.clear();
  app.read.mockReset();
});
afterEach(() => {
  cleanup();
  app.queue.clear();
  goneVideos.clear();
  postFates.renamed([...postFates.names().keys()]);
  postFates.clear();
  expect(app.askOwnPost).not.toHaveBeenCalled();
});

it('has no count before the videos were read, and leaves out one that was deleted', async () => {
  let land = (_clips: object[]) => {};
  app.read.mockReturnValue(new Promise((resolve) => (land = resolve)));
  const { result } = open({ videoIds: ['a', 'b', 'c'] });
  await act(async () => {});
  expect(result.current.count).toBeNull();
  await act(async () => land([send('a'), send('b')]));
  expect(result.current).toMatchObject({ count: 2, isKnown: true });
});

it('has none either while it is not known which videos those are, or once it shows again', async () => {
  app.read.mockImplementation(async (_archive: Archive, ids: string[]) => ids.map((id) => send(id)));
  const { result, rerender } = open({ videoIds: null });
  await act(async () => {});
  expect(result.current).toMatchObject({ count: null, isKnown: false });
  await act(async () => rerender({ videoIds: ['a', 'b'], isShown: false }));
  expect(result.current.count).toBeNull();
  rerender({ videoIds: ['a', 'b'] });
  expect(result.current.count).toBeNull();
  await act(async () => {});
  expect(result.current.count).toBe(2);
  // One goes back to be checked. The page never blinks for that.
  rerender({ videoIds: ['a', 'b'], waiting: [{ id: 'b' }] });
  expect(result.current.count).toBe(1);
  await act(async () => {});
});

it('offers only the climb that still has a free slot, even with alternate takes', async () => {
  app.read.mockResolvedValue([send('a', 'one', 'post'), send('b'), send('c', 'two')]);
  const { result } = open({ videoIds: ['a', 'b', 'c'] });
  await act(async () => {});
  expect(result.current.covers.map(({ id }) => id)).toEqual(['c']);
});

it.each(['REMOVED', 'FAILED'] as const)('offers another take once a post is known to be %s', async (state) => {
  app.read.mockResolvedValue([send('a', 'one', 'post'), send('b')]);
  const { result } = open({ videoIds: ['a', 'b'] });
  await act(async () => {});
  expect(result.current.covers).toEqual([]);
  act(() => postFates.hear([myRow({ id: 'post', state })]));
  expect(result.current.covers.map(({ id }) => id)).toEqual(['b']);
});

it('follows a retry under its new ID, keeping the slot closed if another post took it', async () => {
  app.read.mockResolvedValue([send('a', 'one', 'post'), send('b')]);
  postFates.sentAgain('alex', new Map([['post', 'retry']]));
  goneVideos.hide(['post']);
  const update = (status: PostView['status']) => {
    app.queue.set('retry', post({ id: 'retry', status }));
    act(() => app.heard.forEach((listener) => listener()));
  };
  update({ kind: 'failed', reason: 'slot-taken', canTryAgain: true });
  const { result } = open({ videoIds: ['a', 'b'] });
  await act(async () => {});
  expect(result.current.covers).toEqual([]);
  update({ kind: 'failed', reason: 'unreadable', canTryAgain: false });
  expect(result.current.covers.map(({ id }) => id)).toEqual(['b']);
  update({ kind: 'uploading', safeToLeave: true, pausedWhileAway: false });
  expect(result.current.covers).toEqual([]);
});

it('knows whether anybody else can see one of them', async () => {
  app.read.mockResolvedValue([send('a'), send('b')]);
  const { result } = open({ videoIds: ['a', 'b'] });
  await act(async () => {});
  expect(result.current).toMatchObject({ isAllPrivate: true, isOnePerClimb: true });
  app.posting.add('b');
  act(() => app.heard.forEach((listener) => listener()));
  expect(result.current.isAllPrivate).toBe(false);
  app.posting.clear();
  app.read.mockResolvedValue([send('a', 'one', 'post'), send('b')]);
  const posted = open({ videoIds: ['b', 'a'] });
  await act(async () => {});
  expect(posted.result.current).toMatchObject({ isAllPrivate: false, isOnePerClimb: false, covers: [] });
});
