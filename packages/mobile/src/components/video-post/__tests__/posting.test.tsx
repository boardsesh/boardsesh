// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { VideoPlayer } from 'expo-video';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';

const { phone } = vi.hoisted(() => ({
  phone: {
    posts: [] as unknown[],
    /** Ends the copy into the app's own folder. */
    finish: (_id: string) => {},
    refuse: (_reason: unknown) => {},
    dropped: [] as string[],
    released: [] as unknown[],
    reported: 0,
  },
}));
vi.mock('../../../lib/video-post/phone-copy', () => ({ isCopiedSmaller: () => false, makeSmallerCopyHere: () => {} }));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: () => {
    phone.reported += 1;
  },
}));
vi.mock('../../../lib/temporary-share-image', () => ({
  releaseClip: (...clip: unknown[]) => phone.released.push(clip),
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: {
    post: (input: unknown) => {
      phone.posts.push(input);
      return new Promise((resolve, reject) => {
        phone.finish = resolve;
        phone.refuse = reject;
      });
    },
  },
}));
vi.mock('../open-post-video', () => ({ dropVideoDraft: (id: string) => phone.dropped.push(id) }));

import { PostNotQueued } from '../../../lib/video-post/post-engine-io';
import type { VideoDraft } from '../open-post-video';
import { usePosting } from '../use-posting';

const draft = {
  target: { climb: { uuid: 'abc' } },
  video: { uri: 'try.mov', seconds: 19, width: 1080, height: 1920 },
  bytes: 1,
} as VideoDraft;
const edit = { ...defaultEdit(19_000), coverAtMs: 7_000 };
const playerWith = (read: () => Promise<unknown[]>) => {
  const generateThumbnailsAsync = vi.fn(read);
  return { player: { generateThumbnailsAsync } as unknown as VideoPlayer, generateThumbnailsAsync };
};
const open = (changes: Partial<VideoDraft> = {}) => {
  const opened = { ...draft, ...changes };
  return renderHook(() => usePosting('draft', opened, 'board-1', 1));
};
const settled = () => act(async () => {});

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(phone, { posts: [], dropped: [], released: [], reported: 0 });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('usePosting', () => {
  it('hands the file, the climb and the edit to the queue, once for two taps', async () => {
    const { result } = open();
    const { player, generateThumbnailsAsync } = playerWith(async () => ['the cover']);
    act(() => {
      result.current.post(edit, player);
      result.current.post(edit, player);
    });
    expect(phone.posts).toEqual([
      { uri: 'try.mov', climb: { uuid: 'abc' }, boardUuid: 'board-1', edit, clipMs: 19_000, isCut: false },
    ]);
    expect([result.current.isPosting, result.current.sent]).toEqual([true, null]);
    phone.finish('one');
    await settled();
    expect(result.current.sent).toEqual({ id: 'one', edit, still: 'the cover' });
    expect(generateThumbnailsAsync).toHaveBeenCalledWith([7], expect.anything());
  });

  it('does not wait long for a still, or need one', async () => {
    const { result } = open();
    act(() => result.current.post(edit, playerWith(() => new Promise(() => {})).player));
    phone.finish('one');
    await settled();
    expect(result.current.sent).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(result.current.sent).toEqual({ id: 'one', edit, still: null });
    cleanup();
    const second = open();
    act(() => second.result.current.post(edit, playerWith(() => Promise.reject(new Error('codec'))).player));
    phone.finish('two');
    await settled();
    expect(second.result.current.sent).toMatchObject({ id: 'two', still: null });
  });

  it('says why it could not be kept, and lets the climber try again', async () => {
    const { result } = open();
    const { player } = playerWith(async () => []);
    act(() => result.current.post(edit, player));
    phone.refuse(new PostNotQueued('phone-full'));
    await settled();
    expect([result.current.problem, result.current.isPosting, phone.reported]).toEqual(['phone-full', false, 0]);
    act(() => result.current.post(edit, player));
    expect([result.current.problem, result.current.isPosting]).toEqual([null, true]);
    phone.refuse(new Error('what'));
    await settled();
    expect([result.current.problem, phone.reported, phone.posts.length]).toEqual(['unknown', 1, 2]);
  });

  it('cleans up the picked file with the screen', async () => {
    open().unmount();
    await settled();
    expect([phone.dropped, phone.released]).toEqual([['draft'], [['try.mov', 1, false]]]);
  });

  it('never deletes the file while the queue is still copying it', async () => {
    const { result, unmount } = open();
    act(() => result.current.post(edit, playerWith(async () => []).player));
    unmount();
    await settled();
    expect(phone.released).toEqual([]);
    phone.finish('one');
    await settled();
    expect(phone.released).toEqual([['try.mov', 1, false]]);
  });

  it('leaves Android’s Instagram time to read a file it was given', async () => {
    const { result, unmount } = open();
    act(() => result.current.markHandedOver());
    unmount();
    await settled();
    expect(phone.released).toEqual([['try.mov', 1, true]]);
  });

  describe('with a file that is lent to it', () => {
    const lend = () => {
      const onPosted = vi.fn();
      return { ...open({ lender: { onPosted } }), onPosted };
    };

    it('leaves the file with its owner when nothing was posted, so another climb can be picked', async () => {
      const { unmount, onPosted } = lend();
      unmount();
      await settled();
      expect([phone.dropped, phone.released, onPosted.mock.calls]).toEqual([['draft'], [], []]);
    });

    it('leaves it there after a post that failed', async () => {
      const { result, unmount, onPosted } = lend();
      act(() => result.current.post(edit, playerWith(async () => []).player));
      phone.refuse(new PostNotQueued('phone-full'));
      await settled();
      unmount();
      await settled();
      expect([phone.released, onPosted.mock.calls]).toEqual([[], []]);
    });

    it('says so once it is posted, and cleans the file up from then on', async () => {
      const { result, unmount, onPosted } = lend();
      act(() => result.current.post(edit, playerWith(async () => []).player));
      expect(onPosted).not.toHaveBeenCalled();
      phone.finish('one');
      await settled();
      expect(onPosted).toHaveBeenCalledOnce();
      unmount();
      await settled();
      expect(phone.released).toEqual([['try.mov', 1, false]]);
    });

    it('still cleans up a post that lands after the screen has gone', async () => {
      const { result, unmount, onPosted } = lend();
      act(() => result.current.post(edit, playerWith(async () => []).player));
      unmount();
      phone.finish('one');
      await settled();
      expect(onPosted).toHaveBeenCalledOnce();
      expect(phone.released).toEqual([['try.mov', 1, false]]);
    });
  });
});
