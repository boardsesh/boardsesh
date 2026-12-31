import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import type { VideoCutOptions, VideoCutRequest, VideoCutResult } from '../../../../modules/video-cut/src';

type Cut = {
  request: VideoCutRequest;
  signal: AbortSignal;
  done: (changes?: Partial<VideoCutResult>) => Promise<void>;
  fail: (code: string) => Promise<void>;
};
const { phone } = vi.hoisted(() => ({
  phone: {
    canCut: true,
    isMetered: true,
    generation: 1,
    signedOut: new Set<() => void>(),
    cuts: [] as Cut[],
    /** What the queue was given, and the way to end its own copy of it. */
    posts: [] as { uri: string; edit: unknown; clipMs: number }[],
    keep: [] as { done: (id: string) => void; fail: (why: Error) => void }[],
    released: [] as string[],
    tracked: [] as [string, { outcome: string }][],
    reported: 0,
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('../../../lib/analytics', () => ({
  track: (...event: [string, { outcome: string }]) => phone.tracked.push(event),
}));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    phone.signedOut.add(listener);
    return () => phone.signedOut.delete(listener);
  },
}));
vi.mock('../../../lib/connectivity/metered', () => ({ isMeteredNow: async () => phone.isMetered }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (phone.reported += 1) }));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: (uri: string) => phone.released.push(uri) }));
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 1 } }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: {
    post: (input: (typeof phone.posts)[number]) => {
      phone.posts.push(input);
      return new Promise((resolve, reject) => phone.keep.push({ done: resolve, fail: reject }));
    },
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  isVideoCutAvailable: () => phone.canCut,
  isVideoEditAvailable: () => true,
  isVideoZoomAvailable: () => true,
  cutVideo: (request: VideoCutRequest, { signal }: Required<VideoCutOptions>) =>
    new Promise((resolve, reject) => {
      const uri = `copy-${phone.cuts.length + 1}.mp4`;
      phone.cuts.push({
        request,
        signal,
        done: (changes) => {
          resolve({ uri, seconds: 45, width: 1080, height: 1920, bytes: 100 * MB, ...changes });
          return settled();
        },
        fail: (code) => {
          reject(Object.assign(new Error(code), { code }));
          return settled();
        },
      });
    }),
}));

import { addSticker, defaultEdit, newSticker, type VideoEdit } from '@boardsesh/video-edit';
import { LogNotSaved } from '../../../lib/video-post/log-not-saved';
import { PostNotQueued } from '../../../lib/video-post/post-engine-io';
import { createPostJobs, type JobProblem } from '../../../lib/video-post/post-jobs';
import { parseMarkers } from '../../../lib/video-post/post-markers';
import { draftJob } from '../draft-job';
import type { VideoDraft } from '../open-post-video';
import type { LogOfPost } from '../use-log-to-post';
import { appGoes, resetNative } from './fake-native';
import { choice, video } from '../../../lib/video-post/__tests__/approved-send';
import { fakeStorage } from '../../../lib/video-post/__tests__/fake-storage';

const MB = 1024 * 1024;
const edit: VideoEdit = {
  ...addSticker(defaultEdit(60_000), newSticker('1', { kind: 'flash' })),
  trim: { startMs: 15_000, endMs: 60_000 },
  coverAtMs: 40_000,
};
const settled = () => new Promise<void>((resolve) => setTimeout(resolve));
const t = ((key: string) => key) as unknown as TFunction<'video'>;
const TARGET = { climb: { uuid: 'abc', angle: 40, isMirror: false } } as VideoDraft['target'];
const ON_A_LOG: LogOfPost = { uuid: 'log-1', audience: 'public', target: TARGET };
const UPRIGHT = { width: 1728, height: 3072 };

type Opening = Partial<{
  bytes: number;
  archive: VideoDraft['archive'];
  size: { width: number; height: number };
  edit: VideoEdit;
  settle: () => Promise<LogOfPost>;
}>;
/** One that they posted, and that is on its way into the queue. */
async function start({ bytes = 513 * MB, archive, size = UPRIGHT, edit: made = edit, settle }: Opening = {}) {
  const draft = { target: TARGET, video: { uri: 'picked.mov', seconds: 60, ...size }, bytes, archive } as VideoDraft;
  const save = vi.fn(settle ?? (async () => ON_A_LOG));
  const job = draftJob({
    draft,
    edit: made,
    boardUuid: 'board-1',
    wallSizeId: null,
    logUuid: null,
    approved: null,
    settle: save,
    generation: 1,
    t,
  });
  const stop = new AbortController();
  let answer: JobProblem | null | undefined;
  const run = async () => {
    answer = undefined;
    void job.run({ id: 'one', signal: stop.signal, keep: () => {} }).then((problem) => (answer = problem));
    await settled();
  };
  await run();
  /** Undefined for as long as it is at work. */
  return { job, save, stop, again: run, answer: () => answer };
}
const cut = () => phone.cuts[phone.cuts.length - 1];
const kept = async (id = 'one') => {
  phone.keep.at(-1)?.done(id);
  await settled();
};
const refused = async (why: Error) => {
  phone.keep.at(-1)?.fail(why);
  await settled();
};

beforeEach(() => {
  resetNative();
  phone.signedOut.clear();
  Object.assign(phone, {
    canCut: true,
    isMetered: true,
    generation: 1,
    cuts: [],
    posts: [],
    keep: [],
    released: [],
    tracked: [],
    reported: 0,
  });
});
afterEach(() => expect(phone.signedOut.size).toBe(0));

describe('a video that goes up as it was picked', () => {
  const AS_PICKED = { bytes: 20 * MB };

  it('hands the file, the climb and the edit to the queue, under the id it is shown with', async () => {
    const { answer } = await start(AS_PICKED);
    expect(phone.posts).toEqual([
      {
        id: 'one',
        uri: 'picked.mov',
        climb: TARGET.climb,
        boardUuid: 'board-1',
        wallSizeId: null,
        logUuid: 'log-1',
        isBoundToLog: false,
        edit: { ...edit, layers: [] },
        clipMs: 60_000,
        isCut: false,
      },
    ]);
    expect(answer()).toBeUndefined();
    await kept();
    expect(answer()).toBeNull();
  });

  it('lets go of the picked file only when nothing reads it any more', async () => {
    const { job } = await start(AS_PICKED);
    await kept();
    expect(phone.released).toEqual([]);
    job.dispose();
    expect(phone.released).toEqual(['picked.mov']);
  });

  it('says why it could not be kept, and goes on the log it has when they try again', async () => {
    const { answer, again, save } = await start(AS_PICKED);
    await refused(new PostNotQueued('phone-full'));
    expect([answer(), phone.reported]).toEqual([{ words: 'sent.reason.phoneFull', canTryAgain: true }, 0]);
    await again();
    await refused(new Error('what'));
    expect([answer(), phone.reported]).toEqual([{ words: 'post.failed', canTryAgain: true }, 1]);
    await again();
    await kept();
    expect([answer(), phone.posts.length, save.mock.calls.length]).toEqual([null, 3, 1]);
  });

  it('posts nothing without the log, says why, and goes on once the log is there', async () => {
    let isRefused = true;
    const settle = async () => {
      if (isRefused) {
        throw new LogNotSaved('Your log didn’t save.');
      }
      return ON_A_LOG;
    };
    const { answer, again } = await start({ ...AS_PICKED, settle });
    expect([phone.posts, answer()]).toEqual([[], { words: 'Your log didn’t save.', canTryAgain: true }]);
    isRefused = false;
    await again();
    expect([phone.posts.length, phone.reported]).toEqual([1, 0]);
  });

  it.each([
    ['public', false],
    ['followers', true],
    ['only_me', true],
    ['unknown', true],
  ] as const)('is tied to a log that is %s: %s', async (audience, isBoundToLog) => {
    await start({ ...AS_PICKED, settle: async () => ({ ...ON_A_LOG, audience }) });
    expect(phone.posts).toEqual([expect.objectContaining({ logUuid: 'log-1', isBoundToLog })]);
  });

  it('goes on the climb the way it was up for that log', async () => {
    const asLogged = { ...TARGET, climb: { ...TARGET.climb, angle: 45, isMirror: true } };
    await start({ ...AS_PICKED, settle: async () => ({ ...ON_A_LOG, target: asLogged }) });
    expect(phone.posts).toEqual([expect.objectContaining({ climb: asLogged.climb })]);
  });

  it('is not posted for an account that signed out while its log was being saved', async () => {
    const settle = async () => {
      phone.generation = 2;
      return ON_A_LOG;
    };
    const { answer } = await start({ ...AS_PICKED, settle });
    expect([phone.posts, answer()]).toEqual([[], { words: 'post.signedOut', canTryAgain: false }]);
  });

  it.each([
    ['one of 100 MB', { bytes: 100 * MB }, true, true],
    ['a large one on a phone that can not cut', { bytes: 240 * MB }, false, true],
    ['one of 150 MB over Wi-Fi', { bytes: 150 * MB }, true, false],
    ['one of 250 MB over Wi-Fi', { bytes: 250 * MB }, true, false],
    ['one in 4K over Wi-Fi', { bytes: 150 * MB, size: { width: 2160, height: 3840 } }, true, false],
  ])('is not cut: %s', async (_what, opening, canCut, isMetered) => {
    Object.assign(phone, { canCut, isMetered });
    await start({ ...opening, edit: { ...edit, muted: true } });
    expect([phone.cuts, phone.tracked]).toEqual([[], []]);
    expect(phone.posts).toMatchObject([
      { uri: 'picked.mov', isCut: false, clipMs: 60_000, edit: { trim: edit.trim, muted: true, coverAtMs: 40_000 } },
    ]);
  });
});

describe('a video that needs a smaller copy', () => {
  it('goes up as that copy, with the edit for it', async () => {
    const { answer } = await start();
    expect(cut().request).toMatchObject({ sourceUri: 'picked.mov', startSeconds: 15, endSeconds: 60, muted: true });
    expect(phone.posts).toEqual([]);
    await cut().done();
    expect(phone.posts).toMatchObject([
      {
        id: 'one',
        uri: 'copy-1.mp4',
        logUuid: 'log-1',
        edit: { trim: { startMs: 0, endMs: 45_000 }, coverAtMs: 25_000, layers: [] },
        clipMs: 45_000,
        isCut: true,
      },
    ]);
    // The queue is still copying it.
    expect(phone.released).toEqual([]);
    await kept();
    expect([answer(), phone.released]).toEqual([null, ['copy-1.mp4']]);
    expect(phone.tracked).toMatchObject([
      ['Video Made Smaller', { outcome: 'made', from_mb: 513, to_mb: 100, clip_seconds: 45 }],
    ]);
  });

  it.each([
    ['300 MB', { bytes: 300 * MB }],
    ['8K, which the server would refuse', { bytes: 150 * MB, size: { width: 4320, height: 7680 } }],
  ])('has more room over Wi-Fi: %s', async (_what, opening) => {
    phone.isMetered = false;
    await start(opening);
    expect(cut().request).toMatchObject({ sourceUri: 'picked.mov', maxBytes: 200_000_000 });
    await cut().done();
  });

  it('goes by the connection when it is its turn, and no later one', async () => {
    await start({ bytes: 150 * MB });
    phone.isMetered = false;
    await cut().done({ bytes: 44_000_000 });
    expect([cut().request.maxBytes, phone.cuts.length]).toEqual([45_000_000, 1]);
    expect(phone.posts).toMatchObject([{ uri: 'copy-1.mp4', isCut: true }]);
  });

  it('says why when there is nothing to send, and can be asked again', async () => {
    const { answer, again } = await start();
    await cut().fail('ERR_NO_SPACE');
    expect([answer(), phone.posts]).toEqual([{ words: 'sent.reason.phoneFull', canTryAgain: true }, []]);
    await again();
    await cut().done();
    await kept();
    expect([answer(), phone.posts]).toMatchObject([null, [{ uri: 'copy-2.mp4' }]]);
  });

  it('is told to pick a shorter part when no copy is small enough', async () => {
    const { answer } = await start();
    await cut().fail('ERR_CUT');
    expect(answer()).toEqual({ words: 'post.notSmaller', canTryAgain: false });
  });

  // iOS stops an export in the background. A message or a call over the app can come just before that.
  it.each(['background', 'inactive'] as const)('starts over when the app was %s, once it is back', async (away) => {
    const { answer } = await start();
    appGoes(away);
    await cut().fail('ERR_CUT');
    expect([phone.cuts.length, answer()]).toEqual([1, undefined]);
    appGoes('active');
    await settled();
    expect(phone.cuts.length).toBe(2);
    await cut().done();
    expect([phone.posts, phone.reported]).toMatchObject([[{ uri: 'copy-2.mp4' }], 0]);
    await kept();
  });

  it('is deleted when the queue does not take it', async () => {
    const { answer } = await start();
    await cut().done();
    await refused(new PostNotQueued('phone-full'));
    expect([phone.released, answer()?.words]).toEqual([['copy-1.mp4'], 'sent.reason.phoneFull']);
  });

  it('posts nothing after they removed it, and says nothing about that', async () => {
    const { stop, answer } = await start();
    stop.abort();
    expect(cut().signal.aborted).toBe(true);
    // It can be finished in the moment they remove it.
    await cut().done();
    expect([phone.posts, answer(), phone.released]).toEqual([[], null, ['copy-1.mp4']]);
  });

  it('is never posted as somebody else', async () => {
    const { answer } = await start();
    phone.generation = 2;
    phone.signedOut.forEach((listener) => listener());
    expect(cut().signal.aborted).toBe(true);
    await cut().done();
    expect([phone.released, phone.posts, answer()]).toEqual([
      ['copy-1.mp4'],
      [],
      { words: 'post.signedOut', canTryAgain: false },
    ]);
  });
});

describe('a private video', () => {
  const lend = (linked?: { isSame: () => Promise<boolean>; release: () => void }) => {
    const letGo = vi.fn();
    const onQueued = vi.fn();
    const hold = vi.fn(() => letGo);
    return {
      letGo,
      onQueued,
      archive: {
        owner: 'alex',
        attempt: video('a'),
        current: () => true,
        edit,
        saveCrop: () => {},
        onQueued,
        linked,
        hold,
      },
    };
  };

  it('stays written down as one that can go on when the session runs out during the cut', async () => {
    const kept = new Map<string, string>();
    const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const jobs = createPostJobs({
      makeId: () => id,
      report: vi.fn(),
      storage: fakeStorage(kept),
      isQueued: () => false,
      dropUncopied: () => {},
      session: () => phone.generation,
    });
    jobs.setOwner('alex');
    const { archive } = lend();
    const { board, wallSize, log } = choice('a');
    const approved = { attempt: { ...video('a'), id }, board, wallSize, log };
    const draft = { target: log.target, video: { uri: 'mine.mov', seconds: 60, ...UPRIGHT }, bytes: 5 * MB, archive };
    const settle = async () => ON_A_LOG;
    const given = { edit, boardUuid: null, wallSizeId: 10, logUuid: 'log-a', approved, settle, generation: 1, t };
    jobs.add([draftJob({ draft: draft as unknown as VideoDraft, ...given })]);
    await settled();
    // The token goes first. Nobody has told the jobs that they have no owner yet.
    phone.generation = 2;
    phone.signedOut.forEach((listener) => listener());
    expect(cut().signal.aborted).toBe(true);
    await cut().fail('ERR_ABORTED');
    expect(jobs.leftovers()).toMatchObject([{ id, isWaiting: true, isPreparing: true }]);
    jobs.setOwner(null);
    expect(parseMarkers(kept.get('alex') ?? null)).toMatchObject([{ id, problem: null, send: { attempt: { id } } }]);
    expect(phone.posts).toEqual([]);
    jobs.setOwner('alex');
    jobs.wake();
    expect(jobs.leftovers()).toMatchObject([{ id, isWaiting: true, isPreparing: true }]);
  });

  it('goes up as a cut copy only, however small it is, and stays where it is', async () => {
    const { archive, onQueued, letGo } = lend();
    const { job } = await start({ bytes: 5 * MB, archive });
    expect(phone.posts).toEqual([]);
    await cut().done();
    expect(phone.posts).toMatchObject([{ uri: 'copy-1.mp4', isCut: true, expectedOwner: 'alex', clipMs: 45_000 }]);
    expect(onQueued).not.toHaveBeenCalled();
    await kept('upload');
    expect(onQueued).toHaveBeenCalledWith('upload', { uuid: 'log-1', angle: 40, isMirror: false });
    job.dispose();
    expect([phone.released, letGo.mock.calls.length]).toEqual([['copy-1.mp4'], 1]);
  });

  it('holds its file only while it is at work, and says so when that went to their photos after a failure', async () => {
    const { archive, letGo } = lend();
    let isHere = true;
    const { answer, again } = await start({ bytes: 5 * MB, archive: { ...archive, isHere: () => isHere } });
    expect([archive.hold.mock.calls.length, letGo.mock.calls.length]).toEqual([1, 0]);
    await cut().fail('ERR_NO_SPACE');
    expect([letGo.mock.calls.length, answer()?.canTryAgain]).toEqual([1, true]);
    isHere = false;
    await again();
    expect([letGo.mock.calls.length, phone.cuts.length]).toEqual([2, 1]);
    expect(answer()).toEqual({ words: 'postingNow.again', canTryAgain: false });
  });

  it('is cut straight from their photos, which are closed once nothing reads them', async () => {
    const linked = { isSame: async () => true, release: vi.fn() };
    const { job } = await start({ bytes: 5 * MB, archive: lend(linked).archive });
    expect(cut().request.sourceUri).toBe('picked.mov');
    await cut().done();
    await kept();
    expect(linked.release).not.toHaveBeenCalled();
    job.dispose();
    expect(linked.release).toHaveBeenCalledOnce();
  });

  it.each(['before the cut', 'during it', 'and the cut failed'])(
    'is not posted when they edited it in their photos %s',
    async (when) => {
      const isSame = vi.fn(async () => when !== 'before the cut');
      const { answer } = await start({ bytes: 5 * MB, archive: lend({ isSame, release: () => {} }).archive });
      isSame.mockResolvedValue(false);
      if (when !== 'before the cut') {
        await (when === 'during it' ? cut().done() : cut().fail('gone'));
      }
      expect(phone.cuts).toHaveLength(when === 'before the cut' ? 0 : 1);
      expect(phone.posts).toEqual([]);
      expect(answer()).toEqual({ words: 'sendBatch.changed', canTryAgain: false });
    },
  );

  it.each(['error', 'original', 'too-long', 'too-short'])('is not posted from an unsafe cut (%s)', async (reason) => {
    const { archive, onQueued } = lend();
    const { answer, save } = await start({ bytes: 5 * MB, archive });
    const result = { original: { uri: 'picked.mov' }, 'too-long': { seconds: 60 }, 'too-short': { seconds: 3 } };
    await (reason === 'error' ? cut().fail('ERR_CUT') : cut().done(result[reason as keyof typeof result]));
    expect(answer()?.words).toBeTruthy();
    expect([phone.posts, phone.reported, save.mock.calls, onQueued.mock.calls]).toEqual([[], 0, [], []]);
    expect(phone.released).not.toContain('picked.mov');
  });

  it('is not posted when they may not any more', async () => {
    const { archive, onQueued } = lend();
    await start({ bytes: 5 * MB, archive });
    archive.current = () => false;
    await cut().done();
    expect([phone.posts, phone.released, onQueued.mock.calls]).toEqual([[], ['copy-1.mp4'], []]);
  });
});
