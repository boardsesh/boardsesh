import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoEdit } from '@boardsesh/video-edit';
import type { VideoCutOptions, VideoCutRequest, VideoCutResult } from '../../../../modules/video-cut/src';
import {
  makeSmallerCopy,
  matchesCutLength,
  needsSmallerCopy,
  NoSmallerCopy,
  type PickedClip,
  type SmallerCopyIO,
} from '../smaller-copy';

const MB = 1024 * 1024;
/** Seconds 15 to 60 of a clip of 60, with the cover at 40. */
const EDIT: VideoEdit = {
  version: 1,
  trim: { startMs: 15_000, endMs: 60_000 },
  muted: true,
  coverAtMs: 40_000,
  layers: [],
};
const LARGE = { uri: 'picked.mov', bytes: 513 * MB, edit: EDIT, clipMs: 60_000 };
/** Large enough for a copy, and small enough to go up as it is. */
const FITS = { ...LARGE, bytes: 240 * MB };
const COPY: VideoCutResult = { uri: 'copy.mp4', seconds: 44.98, width: 1080, height: 1920, bytes: 100 * MB };

const cutError = (code: string) => Object.assign(new Error(code), { code });
type Go = {
  request: VideoCutRequest;
  options: Required<VideoCutOptions>;
  done: () => void;
  fail: (why: Error) => void;
};

/** A phone whose cutter is worked by hand. */
function fakePhone() {
  const goes: Go[] = [];
  const looking = new Set<() => void>();
  const phone = {
    goes,
    looking,
    isActive: true,
    now: 0,
    sizes: { 'picked.mov': 1 } as Record<string, number>,
    copy: COPY,
    discarded: [] as string[],
    reported: [] as unknown[],
    counted: [] as Parameters<SmallerCopyIO['count']>[0][],
    /** The app goes to the background, or comes back. */
    turns(isActive: boolean) {
      phone.isActive = isActive;
      [...looking].forEach((changed) => changed());
    },
    /** iOS stops the work because the climber is somewhere else. */
    async cutOff() {
      phone.turns(false);
      goes.at(-1)?.fail(cutError('ERR_CUT'));
      await settled();
      phone.turns(true);
      await settled();
    },
  };
  const io: SmallerCopyIO = {
    cut: (request, options) =>
      new Promise((resolve, reject) => {
        const { signal } = options as Required<VideoCutOptions>;
        // As the real one: an abort settles a moment later, on iOS before the work has quite stopped.
        signal.addEventListener('abort', () => queueMicrotask(() => reject(cutError('ERR_CANCELLED'))));
        const done = () => resolve(phone.copy);
        goes.push({ request, options: options as Required<VideoCutOptions>, done, fail: reject });
      }),
    sizeOf: (uri) => phone.sizes[uri] ?? null,
    discard: (uri) => void phone.discarded.push(uri),
    app: {
      isActive: () => phone.isActive,
      subscribe: (changed) => {
        looking.add(changed);
        return () => void looking.delete(changed);
      },
    },
    now: () => phone.now,
    report: (error) => void phone.reported.push(error),
    count: (copy) => void phone.counted.push(copy),
  };
  return { phone, io };
}
const settled = async () => {
  for (let turn = 0; turn < 10; turn += 1) {
    await Promise.resolve();
  }
};

let phone: ReturnType<typeof fakePhone>['phone'];
let io: SmallerCopyIO;
let run: AbortController;
const onProgress = vi.fn();
const start = (clip: PickedClip = LARGE) => {
  const copying = makeSmallerCopy(clip, { signal: run.signal, onProgress }, io);
  // A test looks at how it ended later on.
  copying.catch(() => {});
  return copying;
};
const outcomes = () => phone.counted.map(({ outcome }) => outcome);

beforeEach(() => {
  ({ phone, io } = fakePhone());
  run = new AbortController();
  onProgress.mockClear();
});

describe('which videos get a smaller copy', () => {
  it.each([
    [100 * MB, true, false],
    [100 * MB + 1, true, true],
    [513 * MB, true, true],
    [513 * MB, false, false],
  ])('%i bytes, on a phone that can cut: %s', (bytes, canCut, isNeeded) =>
    expect(needsSmallerCopy(bytes, canCut)).toBe(isNeeded),
  );

  it.each([
    [150 * MB, true, false],
    [250 * MB, true, false],
    [250 * MB + 1, true, true],
    [300 * MB, false, false],
  ])('%i bytes over Wi-Fi, on a phone that can cut: %s', (bytes, canCut, isNeeded) =>
    expect(needsSmallerCopy(bytes, canCut, false)).toBe(isNeeded),
  );
});

describe('a picture that the server refuses', () => {
  it.each([
    ['8K', { width: 4320, height: 7680 }, true],
    ['one edge too long', { width: 1000, height: 4097 }, true],
    ['too many pixels', { width: 3000, height: 4000 }, true],
    ['4K', { width: 2160, height: 3840 }, false],
    ['exactly the most it takes', { width: 2160, height: 4096 }, false],
    ['no size', { width: 0, height: 0 }, false],
    ['a size that is not known', undefined, false],
  ])('gets a copy over Wi-Fi, whatever it weighs: %s', (_what, picture, isNeeded) => {
    expect(needsSmallerCopy(20 * MB, true, false, picture)).toBe(isNeeded);
    expect(needsSmallerCopy(20 * MB, false, false, picture)).toBe(false);
    expect(needsSmallerCopy(20 * MB, true, true, picture)).toBe(false);
  });

  const IN_8K = { ...FITS, bytes: 60 * MB, isMetered: false, picture: { width: 4320, height: 7680 } };

  it('goes up as the copy, also when that is the larger file', async () => {
    const copying = start(IN_8K);
    expect(phone.goes[0].request.maxBytes).toBe(200_000_000);
    phone.goes[0].done();
    expect(await copying).toMatchObject({ uri: 'copy.mp4', isCut: true });
    expect(phone.counted).toEqual([]);
  });

  it('never goes up itself when the copy fails', async () => {
    const copying = start(IN_8K);
    phone.goes[0].fail(cutError('ERR_CUT'));
    await expect(copying).rejects.toMatchObject({ reason: 'not-smaller' });
  });
});

describe('an approved archive trim', () => {
  it('accepts exactly 100 ms in either direction when the cutter reports fractional seconds', () => {
    expect(matchesCutLength(4.001 * 1000, 3901)).toBe(true);
    expect(matchesCutLength(4.004 * 1000, 4104)).toBe(true);
    expect(matchesCutLength(4.001001 * 1000, 3901)).toBe(false);
  });

  const approved = {
    ...FITS,
    clipMs: 420_000,
    edit: { ...EDIT, trim: { startMs: 207_000, endMs: 228_000 }, coverAtMs: 217_500 },
    requireCut: true,
  };

  it.each([3, 20.899, 21.101, Number.NaN])(
    'rejects %s seconds for a 21-second trim without using the original',
    async (seconds) => {
      phone.copy = { ...COPY, seconds };
      const copying = start(approved);
      phone.goes[0].done();
      await expect(copying).rejects.toBeInstanceOf(NoSmallerCopy);
      expect(phone.discarded).toEqual(['copy.mp4']);
      expect([phone.counted, phone.reported]).toEqual([[], []]);
    },
  );

  it.each([20.9, 21, 21.1])('allows frame rounding to %s seconds and keeps the chosen cover', async (seconds) => {
    phone.copy = { ...COPY, seconds };
    const copying = start(approved);
    phone.goes[0].done();
    const copy = await copying;
    expect(copy).toMatchObject({ isCut: true, uri: COPY.uri, edit: { coverAtMs: 10_500, muted: true } });
    copy?.release();
    expect(phone.discarded).toEqual(['copy.mp4']);
  });
});

describe('the connection', () => {
  const requestOf = (clip: PickedClip) => {
    void start(clip);
    return phone.goes[phone.goes.length - 1].request;
  };

  it.each([
    ['mobile data', { isMetered: true }, 45_000_000],
    ['one that is not known', {}, 45_000_000],
    ['Wi-Fi', { isMetered: false }, 200_000_000],
  ])('decides how large the copy may be: %s', (_what, connection, maxBytes) => {
    expect(requestOf({ ...LARGE, ...connection }).maxBytes).toBe(maxBytes);
    // A small one from the private library too: it is always cut.
    expect(requestOf({ ...LARGE, bytes: 5 * MB, requireCut: true, ...connection }).maxBytes).toBe(maxBytes);
  });

  it('changes nothing else about the copy, such as its frame rate', () => {
    const { maxBytes: _metered, ...onMobileData } = requestOf({ ...LARGE, isMetered: true });
    const { maxBytes: _wifi, ...onWifi } = requestOf({ ...LARGE, isMetered: false });
    expect(onWifi).toEqual(onMobileData);
    expect(Object.keys(onWifi).sort()).toEqual(['endSeconds', 'muted', 'sourceUri', 'startSeconds']);
  });

  it('never lets the original out of the private library, also over Wi-Fi', async () => {
    const copying = start({ ...FITS, requireCut: true, isMetered: false });
    phone.goes[0].fail(cutError('ERR_CUT'));
    await expect(copying).rejects.toBeInstanceOf(NoSmallerCopy);
  });
});

describe('a smaller copy', () => {
  it('is only the part that is kept, with an edit that fits it', async () => {
    const copying = start();
    expect(phone.goes[0].request).toEqual({
      sourceUri: 'picked.mov',
      startSeconds: 15,
      endSeconds: 60,
      muted: true,
      maxBytes: 45_000_000,
    });
    phone.goes[0].options.onProgress(0.43);
    phone.now = 31_000;
    phone.goes[0].done();
    const copy = await copying;
    expect(copy).toMatchObject({
      uri: 'copy.mp4',
      clipMs: 44_980,
      edit: { trim: { startMs: 0, endMs: 44_980 }, muted: true, coverAtMs: 25_000 },
      isCut: true,
    });
    expect(onProgress.mock.calls).toEqual([[0], [0.43]]);
    expect(phone.counted).toEqual([
      { outcome: 'made', fromBytes: 513 * MB, toBytes: 100 * MB, clipMs: 45_000, tookMs: 31_000 },
    ]);
    // It is there until the queue has its own.
    expect([phone.discarded, phone.looking.size]).toEqual([[], 0]);
    copy?.release();
    expect(phone.discarded).toEqual(['copy.mp4']);
  });

  it.each([
    ['as large as the picked one', { bytes: 240 * MB }],
    ['empty', { bytes: 0 }],
    ['without a length', { seconds: 0 }],
  ])('is not used when it comes out %s: the picked one goes', async (_what, changes) => {
    phone.copy = { ...COPY, ...changes };
    const copying = start(FITS);
    phone.goes[0].done();
    const copy = await copying;
    expect(copy).toMatchObject({ uri: 'picked.mov', edit: EDIT, clipMs: 60_000, isCut: false });
    expect([phone.discarded, outcomes(), phone.reported]).toEqual([['copy.mp4'], ['kept-original'], []]);
    // The picked file is not ours to delete here.
    copy?.release();
    expect(phone.discarded).toEqual(['copy.mp4']);
  });

  it('is not used while it is still too large to send', async () => {
    phone.copy = { ...COPY, bytes: 300 * MB };
    const copying = start();
    phone.goes[0].done();
    await expect(copying).rejects.toMatchObject({ reason: 'not-smaller' });
    expect([phone.discarded, outcomes(), phone.reported.length]).toEqual([['copy.mp4'], ['failed'], 1]);
  });
});

describe('when there is no copy', () => {
  it('sends the picked one if that is small enough, and tells us', async () => {
    const copying = start(FITS);
    const why = cutError('ERR_CUT');
    phone.goes[0].fail(why);
    expect(await copying).toMatchObject({ uri: 'picked.mov', edit: EDIT, clipMs: 60_000 });
    expect([phone.goes.length, phone.reported, outcomes()]).toEqual([1, [why], ['kept-original']]);
  });

  it('says so if the picked one is too large', async () => {
    const copying = start();
    phone.goes[0].fail(cutError('ERR_CUT'));
    await expect(copying).rejects.toBeInstanceOf(NoSmallerCopy);
    await expect(copying).rejects.toMatchObject({ reason: 'not-smaller' });
    expect([phone.reported.length, phone.counted]).toMatchObject([1, [{ outcome: 'failed', toBytes: null }]]);
  });

  it('tells a full phone apart, which is no fault of ours, and does not start over for it', async () => {
    const copying = start();
    phone.turns(false);
    phone.goes[0].fail(cutError('ERR_NO_SPACE'));
    await expect(copying).rejects.toMatchObject({ reason: 'phone-full' });
    expect([phone.goes.length, phone.reported, outcomes()]).toEqual([1, [], ['failed']]);
    // The picked one can still fit: on an iPhone the queue's copy of it takes no room.
    phone.turns(true);
    const smaller = start(FITS);
    phone.goes[1].fail(cutError('ERR_NO_SPACE'));
    expect(await smaller).toMatchObject({ uri: 'picked.mov' });
  });

  it('tells a picked video that is gone apart', async () => {
    phone.sizes = {};
    const copying = start(FITS);
    phone.goes[0].fail(cutError('ERR_SOURCE'));
    await expect(copying).rejects.toMatchObject({ reason: 'file-gone' });
    expect([phone.reported, outcomes()]).toEqual([[], ['failed']]);
  });
});

describe('when the climber is in another app', () => {
  it('starts over by itself once they are back, and only times that go', async () => {
    const copying = start();
    phone.goes[0].options.onProgress(0.8);
    phone.now = 25_000;
    phone.turns(false);
    phone.goes[0].fail(cutError('ERR_CUT'));
    await settled();
    // It would only be stopped again.
    expect(phone.goes).toHaveLength(1);
    phone.now = 600_000;
    phone.turns(true);
    await settled();
    expect(phone.goes).toHaveLength(2);
    expect(onProgress).toHaveBeenLastCalledWith(0);
    phone.now = 620_000;
    phone.goes[1].done();
    expect(await copying).toMatchObject({ uri: 'copy.mp4' });
    expect([phone.reported, phone.counted]).toMatchObject([[], [{ outcome: 'made', tookMs: 20_000 }]]);
    expect(phone.looking.size).toBe(0);
  });

  it('does so for a moment away that was over before it failed', async () => {
    const copying = start();
    phone.turns(false);
    phone.turns(true);
    phone.goes[0].fail(cutError('ERR_CUT'));
    await settled();
    phone.goes[1].done();
    expect(await copying).toMatchObject({ uri: 'copy.mp4' });
  });

  it('gives up after three times, without telling us', async () => {
    const copying = start();
    await phone.cutOff();
    await phone.cutOff();
    await phone.cutOff();
    await expect(copying).rejects.toMatchObject({ reason: 'not-smaller' });
    expect([phone.goes.length, phone.reported, outcomes()]).toEqual([3, [], ['failed']]);
  });

  it('does not wait for them any longer when it is stopped', async () => {
    const copying = start();
    phone.turns(false);
    phone.goes[0].fail(cutError('ERR_CUT'));
    await settled();
    run.abort();
    expect(await copying).toBeNull();
    expect([phone.goes.length, outcomes(), phone.looking.size]).toEqual([1, ['stopped'], 0]);
  });
});

describe('when it is stopped', () => {
  it('is over without an error, a report or a video to send', async () => {
    const copying = start(FITS);
    run.abort();
    expect(await copying).toBeNull();
    expect([phone.reported, phone.discarded, outcomes()]).toEqual([[], [], ['stopped']]);
  });

  it('deletes a copy that was finished in the same moment', async () => {
    const copying = start();
    phone.goes[0].done();
    run.abort();
    expect(await copying).toBeNull();
    expect([phone.discarded, outcomes()]).toEqual([['copy.mp4'], ['stopped']]);
  });

  it('does not begin when it was stopped before that', async () => {
    run.abort();
    expect(await start()).toBeNull();
    expect([phone.goes, phone.counted]).toEqual([[], []]);
  });
});
