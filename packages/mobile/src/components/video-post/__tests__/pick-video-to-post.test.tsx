// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Asset = { uri: string; width: number; height: number; duration: number | null; fileSize: number };
const { phone } = vi.hoisted(() => ({
  phone: {
    picks: [] as (Asset[] | Error)[],
    asked: 0,
    sizes: {} as Record<string, number>,
    generation: 1,
    questions: [] as string[],
    explained: [] as (string | undefined)[],
    buttons: [] as string[],
    answers: [] as boolean[],
    opened: [] as unknown[],
    discarded: [] as string[],
    /** Something that happens while the picker is open. */
    meanwhile: () => {},
    canCut: false,
    /** The picker is still open, or still fetching. */
    answer: null as Promise<void> | null,
  },
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../../modules/video-cut/src', () => ({ isVideoCutAvailable: () => phone.canCut }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
}));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  discardVideo: (uri: string) => phone.discarded.push(uri),
}));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => phone.sizes[uri] ?? null },
}));
vi.mock('../../../providers/dialog-provider', () => {
  type Question = { title: string; message?: string; confirmLabel: string; cancelLabel: string };
  const confirm = async ({ title, message, confirmLabel, cancelLabel }: Question) => {
    phone.questions.push(title);
    phone.explained.push(message);
    phone.buttons.push(cancelLabel, confirmLabel);
    return phone.answers.shift() ?? false;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../video-compare/pick-videos', () => ({
  pickVideos: async () => {
    phone.asked += 1;
    const picked = phone.picks.shift() ?? [];
    phone.meanwhile();
    await phone.answer;
    if (picked instanceof Error) {
      throw picked;
    }
    return picked;
  },
}));
vi.mock('../open-post-video', () => ({ openPostVideo: (draft: unknown) => phone.opened.push(draft) }));

import type { VideoPostTarget } from '../video-post-target';
import { usePickVideoToPost } from '../use-pick-video-to-post';

const MB = 1024 * 1024;
const target = { climb: { uuid: 'abc' } } as VideoPostTarget;
const asset = (uri: string, changes: Partial<Asset> = {}) => ({
  uri,
  width: 1080,
  height: 1920,
  duration: 19_000,
  // The one in the photo library: not the size of the copy that was handed over.
  fileSize: 44 * MB,
  ...changes,
});
async function pick() {
  const { result } = renderHook(() => usePickVideoToPost());
  await act(() => result.current.pick(target));
  return result;
}

beforeEach(() => {
  Object.assign(phone, {
    picks: [[asset('good.mov')]],
    asked: 0,
    sizes: {
      'good.mov': 20 * MB,
      'second.mov': 30 * MB,
      'huge.mov': 251 * MB,
      'limit.mov': 250 * MB,
      '3k.mov': 513 * MB,
    },
    generation: 1,
    questions: [],
    explained: [],
    buttons: [],
    answers: [],
    opened: [],
    discarded: [],
    meanwhile: () => {},
    canCut: false,
    answer: null,
  });
});
afterEach(cleanup);

describe('usePickVideoToPost', () => {
  it('goes from the picker to the Post screen, with the size of the file itself', async () => {
    const result = await pick();
    expect(phone.opened).toEqual([
      {
        target,
        video: { uri: 'good.mov', seconds: 19, width: 1080, height: 1920, bytes: 44 * MB },
        bytes: 20 * MB,
      },
    ]);
    // The screen owns the file now.
    expect([phone.discarded, phone.questions, result.current.picking]).toEqual([[], [], false]);
  });

  it('does nothing when nothing comes from the picker, and opens it again when they ask', async () => {
    phone.picks = [[], [asset('good.mov')]];
    const result = await pick();
    expect([phone.opened, phone.questions, result.current.picking]).toEqual([[], [], false]);
    await act(() => result.current.pick(target));
    expect(phone.opened).toHaveLength(1);
  });

  it('says no to more than 250 MB on a build that can not cut, and offers the picker again', async () => {
    phone.picks = [[asset('huge.mov')], [asset('limit.mov')]];
    phone.answers = [true];
    await pick();
    expect(phone.questions).toEqual(['That video is over 250 MB']);
    expect(phone.discarded).toEqual(['huge.mov']);
    expect(phone.opened).toMatchObject([{ video: { uri: 'limit.mov' } }]);
  });

  it('takes a video of any size on a build that can make a smaller copy', async () => {
    Object.assign(phone, { canCut: true, picks: [[asset('3k.mov')]] });
    await pick();
    expect([phone.questions, phone.discarded]).toEqual([[], []]);
    expect(phone.opened).toMatchObject([{ video: { uri: '3k.mov' }, bytes: 513 * MB }]);
  });

  const SIDEWAYS = 'This one was filmed sideways. Hold your phone upright next time, or pick another.';
  const NOT_9_16 = 'This one isn’t 9:16. Crop it to 9:16 in your photos, or pick another.';
  it.each([
    ['landscape', 3840, 2160, SIDEWAYS],
    ['square', 1080, 1080, NOT_9_16],
    ['3:4', 1080, 1440, NOT_9_16],
    ['taller than 9:16', 886, 1920, NOT_9_16],
    ['just too wide', 1102, 1920, NOT_9_16],
  ])('says why it takes no %s video, and offers the picker again', async (_shape, width, height, why) => {
    phone.picks = [[asset('second.mov', { width, height })], [asset('good.mov')]];
    phone.answers = [true];
    await pick();
    expect(phone.questions).toEqual(['Videos need to be full-screen portrait']);
    expect([phone.explained, phone.buttons]).toEqual([[why], ['Cancel', 'Pick another']]);
    expect(phone.discarded).toEqual(['second.mov']);
    expect(phone.opened).toMatchObject([{ video: { uri: 'good.mov' } }]);
  });

  it.each([
    [1728, 3072],
    [2160, 3840],
    [1101, 1920],
    [1059, 1920],
  ])('takes a video of %i x %i', async (width, height) => {
    phone.picks = [[asset('good.mov', { width, height })]];
    await pick();
    expect([phone.questions, phone.discarded]).toEqual([[], []]);
    expect(phone.opened).toMatchObject([{ video: { width, height } }]);
  });

  it('talks about the shape and not the size of a video that has both wrong', async () => {
    phone.picks = [[asset('huge.mov', { width: 3840, height: 2160 })]];
    await pick();
    expect([phone.explained, phone.discarded, phone.opened]).toEqual([[SIDEWAYS], ['huge.mov'], []]);
  });

  it.each([
    ['a file that is gone', asset('gone.mov')],
    ['a file without a length', asset('good.mov', { duration: null })],
    // Never told that it was filmed wrong, because nobody knows.
    ['a file without a size in pixels', asset('good.mov', { width: 0, height: 0 })],
  ])('can not use %s, and leaves it at that when the climber does', async (_what, picked) => {
    phone.picks = [[picked]];
    await pick();
    expect([phone.questions, phone.opened, phone.asked]).toEqual([['We can’t read that video'], [], 1]);
    expect(phone.discarded).toEqual([picked.uri]);
  });

  it('says so when the picker breaks', async () => {
    phone.picks = [new Error('iCloud'), [asset('good.mov')]];
    phone.answers = [true];
    await pick();
    expect(phone.questions).toEqual(['That video didn’t open']);
    expect(phone.opened).toHaveLength(1);
  });

  it('says that it takes long after five seconds, and starts counting again with the next one', async () => {
    vi.useFakeTimers();
    try {
      let answer = () => {};
      const open = () => {
        phone.answer = new Promise((resolve) => {
          answer = resolve;
        });
      };
      open();
      const { result } = renderHook(() => usePickVideoToPost());
      const now = () => [result.current.picking, result.current.takesLong];
      expect(now()).toEqual([false, false]);
      act(() => void result.current.pick(target));
      act(() => void vi.advanceTimersByTime(4_999));
      expect(now()).toEqual([true, false]);
      act(() => void vi.advanceTimersByTime(1));
      expect(now()).toEqual([true, true]);
      await act(async () => answer());
      expect(now()).toEqual([false, false]);
      open();
      act(() => void result.current.pick(target));
      expect(now()).toEqual([true, false]);
      await act(async () => answer());
      act(() => void vi.advanceTimersByTime(10_000));
      expect(now()).toEqual([false, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the picker once for two fast taps', async () => {
    const { result } = renderHook(() => usePickVideoToPost());
    await act(async () => {
      void result.current.pick(target);
      void result.current.pick(target);
    });
    expect([phone.asked, phone.opened.length]).toEqual([1, 1]);
  });

  it('never opens for the next account what the one before picked', async () => {
    phone.meanwhile = () => {
      phone.generation = 2;
    };
    await pick();
    expect([phone.opened, phone.questions, phone.discarded]).toEqual([[], [], ['good.mov']]);
  });
});
