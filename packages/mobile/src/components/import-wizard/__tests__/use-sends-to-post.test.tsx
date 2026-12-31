// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';

const app = vi.hoisted(() => ({ read: vi.fn(), posting: new Set<string>(), heard: new Set<() => void>() }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../lib/attempts/playable-attempts', () => ({ playableAttempts: app.read }));
vi.mock('../../../lib/attempts/session-videos', () => ({}));
vi.mock('../../../lib/video-post/posted-sends', () => ({ sendSlot: ({ climb }: { climb: string }) => climb }));
vi.mock('../../../lib/video-post/send-batch', () => ({
  eligibleSend: ({ outcome, postId }: { outcome: string; postId: string | null }) => outcome === 'send' && !postId,
}));
vi.mock('../../../lib/video-post/video-posts', () => ({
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
  // The other one is left out because it is posted, and not because its climb has one already.
  expect(posted.result.current).toMatchObject({ isAllPrivate: false, isOnePerClimb: false });
});
