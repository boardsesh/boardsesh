// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoFile } from '../../../lib/climb-videos/video-file';

const { phone } = vi.hoisted(() => ({
  phone: {
    account: 1,
    asked: [] as string[],
    /** What they answer to each question. */
    again: [] as boolean[],
    released: [] as boolean[],
    signals: [] as AbortSignal[],
    fetch: async (_signal: AbortSignal): Promise<unknown> => null,
    reported: 0,
    refreshed: 0,
  },
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: () => void (phone.refreshed += 1) }),
}));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.account,
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (phone.reported += 1) }));
vi.mock('../../../lib/climb-videos/video-file', () => {
  class VideoFileError extends Error {
    constructor(readonly problem: string) {
      super(problem);
    }
  }
  return {
    VideoFileError,
    fetchVideoFile: async (_id: string, _generation: number, signal: AbortSignal) => {
      phone.signals.push(signal);
      return phone.fetch(signal);
    },
  };
});
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async ({ title }: { title: string }) => {
    phone.asked.push(title);
    return phone.again.shift() ?? false;
  };
  const choose = async ({ title }: { title: string }) => void phone.asked.push(title);
  return { useConfirm: () => confirm, useChoose: () => choose };
});

import { VideoFileError } from '../../../lib/climb-videos/video-file';
import { useGetVideo } from '../use-get-video';

const file = { uri: 'cache/one.mp4', bytes: 9, release: (handedOver: boolean) => phone.released.push(handedOver) };
const get = () => renderHook(() => useGetVideo(1));
const refuse = (problem: 'gone' | 'phone-full' | 'failed') => async () => {
  throw new VideoFileError(problem);
};
const pending = () => {
  let finish = (_file: unknown) => {};
  phone.fetch = () => new Promise((resolve) => (finish = resolve));
  return () => finish(file);
};

beforeEach(() => {
  Object.assign(phone, {
    account: 1,
    asked: [],
    again: [],
    released: [],
    signals: [],
    fetch: async () => file,
    reported: 0,
    refreshed: 0,
  });
});
afterEach(cleanup);

describe('getting a video from the server', () => {
  it('gives the file to whoever asked, and one at a time', async () => {
    const { result } = get();
    const use = vi.fn(async (_file: VideoFile) => {});
    await act(async () => {
      await Promise.all([result.current.get('one', use), result.current.get('two', use)]);
    });
    expect(use.mock.calls.map(([given]) => given)).toEqual([file]);
    expect(result.current.isGetting).toBe(false);
  });

  it('asks before it tries again', async () => {
    phone.fetch = refuse('failed');
    phone.again = [true, false];
    const { result } = get();
    await act(() => result.current.get('one', async () => {}));
    expect([phone.signals.length, phone.asked.length, result.current.isGetting]).toEqual([2, 2, false]);
  });

  it('says that the phone is full, in those words', async () => {
    phone.fetch = refuse('phone-full');
    const { result } = get();
    await act(() => result.current.get('one', async () => {}));
    expect(phone.asked).toEqual(['This phone is full. Free up some space and try again.']);
  });

  it('does not offer to try again for a video that is gone, and refreshes the lists', async () => {
    phone.fetch = refuse('gone');
    phone.again = [true];
    const { result } = get();
    await act(() => result.current.get('one', async () => {}));
    expect(phone.asked).toEqual(['This video isn’t available any more.']);
    expect([phone.signals.length, phone.refreshed]).toEqual([1, 2]);
  });

  it('stops when they say so, and asks nothing after that', async () => {
    const finish = pending();
    const { result } = get();
    const use = vi.fn(async () => {});
    let ended: Promise<void> | undefined;
    act(() => {
      ended = result.current.get('one', use);
    });
    expect(result.current.isGetting).toBe(true);
    act(() => result.current.cancel());
    expect([result.current.isGetting, phone.signals[0]?.aborted]).toEqual([false, true]);
    await act(async () => {
      finish();
      await ended;
    });
    expect([use.mock.calls.length, phone.asked, phone.released]).toEqual([0, [], [false]]);
  });

  it('stops with the screen', () => {
    pending();
    const { result, unmount } = get();
    act(() => void result.current.get('one', async () => {}));
    unmount();
    expect(phone.signals[0]?.aborted).toBe(true);
  });

  it.each<[string, (hook: ReturnType<typeof get>) => void]>([
    ['they stopped it', ({ result }) => result.current.cancel()],
    ['the screen went', ({ unmount }) => unmount()],
    ['somebody else signed in', () => (phone.account = 2)],
  ])('tells whoever uses the file that %s', async (_, happens) => {
    const hook = get();
    const wanted: boolean[] = [];
    await act(() =>
      hook.result.current.get('one', async (_file, isWanted) => {
        wanted.push(isWanted());
        happens(hook);
        wanted.push(isWanted());
      }),
    );
    expect(wanted).toEqual([true, false]);
  });

  it('gives nothing to the next account', async () => {
    const finish = pending();
    const { result } = get();
    const use = vi.fn(async () => {});
    let ended: Promise<void> | undefined;
    act(() => {
      ended = result.current.get('one', use);
    });
    phone.account = 2;
    await act(async () => {
      finish();
      await ended;
    });
    expect([use.mock.calls.length, phone.asked, phone.released]).toEqual([0, [], [false]]);
  });

  it('waits with its question until the picker is closed', async () => {
    phone.fetch = refuse('failed');
    const { result } = get();
    let close = () => {};
    const picking = new Promise<void>((resolve) => (close = resolve));
    let ended: Promise<void> | undefined;
    await act(async () => {
      ended = result.current.get('one', async () => {}, picking);
    });
    expect(phone.asked).toEqual([]);
    await act(async () => {
      close();
      await ended;
    });
    expect(phone.asked).toHaveLength(1);
  });

  it('asks and reports when the file came but could not be used', async () => {
    const { result } = get();
    await act(() =>
      result.current.get('one', async () => {
        throw new Error('no share sheet');
      }),
    );
    expect([phone.asked.length, phone.reported]).toEqual([1, 1]);
  });
});
