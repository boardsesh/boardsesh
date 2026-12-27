// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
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
    generation: 1,
    settled: 0,
    /** The log it goes on, once that is there. */
    log: async (): Promise<LogOfPost> => {
      throw new Error('Not set');
    },
  },
}));
const counted = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: counted }));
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
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
}));
vi.mock('../open-post-video', () => ({ dropVideoDraft: (id: string) => phone.dropped.push(id) }));

import { LogNotSaved } from '../../../lib/video-post/log-not-saved';
import { PostNotQueued } from '../../../lib/video-post/post-engine-io';
import type { VideoDraft } from '../open-post-video';
import type { LogOfPost } from '../use-log-to-post';
import { usePosting } from '../use-posting';

const draft = {
  target: { climb: { uuid: 'abc', angle: 40, isMirror: false } },
  video: { uri: 'try.mov', seconds: 19, width: 1080, height: 1920 },
  bytes: 1,
} as VideoDraft;
const ON_A_LOG: LogOfPost = { uuid: 'log-1', audience: 'public', target: draft.target };
const edit = { ...defaultEdit(19_000), coverAtMs: 7_000 };
const open = (changes: Partial<VideoDraft> = {}) => {
  const opened = { ...draft, ...changes };
  const settle = async () => {
    phone.settled += 1;
    return phone.log();
  };
  return renderHook(() =>
    usePosting('draft', opened, { boardUuid: 'board-1', begin: () => settle, letGo: () => {} }, 1),
  );
};
const settled = () => act(async () => {});

beforeEach(() => {
  vi.useFakeTimers();
  counted.mockClear();
  Object.assign(phone, {
    posts: [],
    dropped: [],
    released: [],
    reported: 0,
    generation: 1,
    settled: 0,
    log: async () => ON_A_LOG,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('usePosting', () => {
  it('hands the file, the climb and the edit to the queue, once for two taps', async () => {
    const { result } = open();
    await act(async () => {
      result.current.post(edit);
      result.current.post(edit);
    });
    expect(phone.posts).toEqual([
      {
        uri: 'try.mov',
        climb: draft.target.climb,
        boardUuid: 'board-1',
        logUuid: 'log-1',
        isBoundToLog: false,
        edit,
        clipMs: 19_000,
        isCut: false,
      },
    ]);
    expect(phone.settled).toBe(1);
    expect([result.current.isPosting, result.current.sent]).toEqual([true, null]);
    phone.finish('one');
    await settled();
    expect(result.current.sent).toEqual({ id: 'one', edit, log: ON_A_LOG });
  });

  it('says why it could not be kept, and lets the climber try again', async () => {
    const { result } = open();
    await act(async () => result.current.post(edit));
    phone.refuse(new PostNotQueued('phone-full'));
    await settled();
    expect([result.current.problem, result.current.isPosting, phone.reported]).toEqual(['phone-full', false, 0]);
    await act(async () => result.current.post(edit));
    expect([result.current.problem, result.current.isPosting]).toEqual([null, true]);
    phone.refuse(new Error('what'));
    await settled();
    expect([result.current.problem, phone.reported, phone.posts.length]).toEqual(['unknown', 1, 2]);
    // The second go is the same yes.
    expect(counted.mock.calls).toEqual([
      [{ name: 'Video Post Confirmed', properties: { count_bucket: '1', surface: 'climb' } }],
    ]);
  });

  it('posts nothing without the log, says why, and goes on once the log is there', async () => {
    phone.log = () => Promise.reject(new LogNotSaved('Your log didn’t save.'));
    const { result } = open();
    await act(async () => result.current.post(edit));
    expect(phone.posts).toEqual([]);
    expect([result.current.problem, result.current.isPosting, result.current.sent]).toEqual([
      { words: 'Your log didn’t save.' },
      false,
      null,
    ]);
    phone.log = async () => ON_A_LOG;
    await act(async () => result.current.post(edit));
    expect([result.current.problem, phone.posts.length, phone.reported]).toEqual([null, 1, 0]);
  });

  it.each([
    ['public', false],
    ['followers', true],
    ['only_me', true],
    ['unknown', true],
  ] as const)('ties the video to a log that is %s: %s', async (audience, isBoundToLog) => {
    phone.log = async () => ({ ...ON_A_LOG, audience });
    const { result } = open();
    await act(async () => result.current.post(edit));
    expect(phone.posts).toEqual([expect.objectContaining({ logUuid: 'log-1', isBoundToLog })]);
  });

  it('leaves the log to the server when this phone could not tell which', async () => {
    phone.log = async () => ({ ...ON_A_LOG, uuid: null, audience: 'unknown' });
    const { result } = open();
    await act(async () => result.current.post(edit));
    expect(phone.posts).toEqual([expect.objectContaining({ logUuid: null, isBoundToLog: true })]);
  });

  it('posts the climb the way it was up for that log', async () => {
    const asLogged = { ...draft.target, climb: { ...draft.target.climb, angle: 45, isMirror: true } };
    phone.log = async () => ({ ...ON_A_LOG, target: asLogged });
    const { result } = open();
    await act(async () => result.current.post(edit));
    expect(phone.posts).toEqual([expect.objectContaining({ climb: asLogged.climb })]);
  });

  it('posts nothing for an account that signed out while its log was being saved', async () => {
    phone.log = async () => {
      phone.generation = 2;
      return ON_A_LOG;
    };
    const { result } = open();
    await act(async () => result.current.post(edit));
    expect([phone.posts, result.current.problem]).toEqual([[], 'signed-out']);
  });

  it('cleans up the picked file with the screen', async () => {
    open().unmount();
    await settled();
    expect([phone.dropped, phone.released]).toEqual([['draft'], [['try.mov', 1, false]]]);
  });

  it('never deletes the file while the queue is still copying it', async () => {
    const { result, unmount } = open();
    await act(async () => result.current.post(edit));
    unmount();
    await settled();
    expect(phone.released).toEqual([]);
    phone.finish('one');
    await settled();
    expect(phone.released).toEqual([['try.mov', 1, false]]);
  });

  describe('when the page of the video goes on with the file', () => {
    it.each([false, true])(
      'leaves it to that page, which says whether Instagram reads it: %s',
      async (isAtInstagram) => {
        const { result, unmount } = open();
        await act(async () => result.current.post(edit));
        phone.finish('one');
        await settled();
        const release = result.current.handOver();
        unmount();
        await settled();
        expect(phone.released).toEqual([]);
        release(isAtInstagram);
        expect(phone.released).toEqual([['try.mov', 1, isAtInstagram]]);
      },
    );

    it('never deletes a private video, and closes a linked one only then', async () => {
      const linked = { isSame: async () => true, release: vi.fn() };
      // What was filmed here would move to their photos, and Instagram still gets it from where it is.
      const letGo = vi.fn();
      const hold = vi.fn(() => letGo);
      const lent = { owner: 'alex', edit, current: () => true, saveCrop: () => {}, onQueued: () => {} };
      const archive = { ...lent, linked, hold };
      const { result, unmount } = open({ archive });
      const release = result.current.handOver();
      unmount();
      await settled();
      expect([hold, letGo, linked.release].map(({ mock }) => mock.calls.length)).toEqual([1, 0, 0]);
      release(false);
      expect([letGo.mock.calls.length, linked.release.mock.calls.length, phone.released]).toEqual([1, 1, []]);
    });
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
      await act(async () => result.current.post(edit));
      phone.refuse(new PostNotQueued('phone-full'));
      await settled();
      unmount();
      await settled();
      expect([phone.released, onPosted.mock.calls]).toEqual([[], []]);
    });

    it('says so once it is posted, and cleans the file up from then on', async () => {
      const { result, unmount, onPosted } = lend();
      await act(async () => result.current.post(edit));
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
      await act(async () => result.current.post(edit));
      unmount();
      phone.finish('one');
      await settled();
      expect(onPosted).toHaveBeenCalledOnce();
      expect(phone.released).toEqual([['try.mov', 1, false]]);
    });
  });
});
