import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';

type Listener = (event: { status: string }) => void;
type Made = { uri: string; released: boolean; readsAhead?: number };
const { phone } = vi.hoisted(() => ({
  phone: { made: [] as Made[], loads: 'readyToPlay', times: [] as number[], os: 'ios' },
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock('expo-video', () => ({
  createVideoPlayer: (uri: string) => {
    const made: Made = { uri, released: false };
    phone.made.push(made);
    let tell: Listener = () => {};
    let readsAhead: number | undefined;
    queueMicrotask(() => {
      // Too late from here on: the player has read as much of the file as it was allowed to.
      made.readsAhead = readsAhead;
      tell({ status: phone.loads });
    });
    return {
      status: 'loading',
      set bufferOptions({ maxBufferBytes }: { maxBufferBytes?: number }) {
        readsAhead = maxBufferBytes;
      },
      addListener: (_event: string, listener: Listener) => {
        tell = listener;
        return { remove: () => {} };
      },
      generateThumbnailsAsync: async ([at]: number[]) => {
        phone.times.push(at);
        return [{ still: uri }];
      },
      release: () => {
        made.released = true;
      },
    };
  },
}));

import { FILE_READ_AHEAD_BYTES } from '../../video-read-ahead';
import { readOwnStill } from '../own-still';

beforeEach(() => {
  Object.assign(phone, { made: [], loads: 'readyToPlay', times: [], os: 'ios' });
});

describe('the picture of a video that is only on this phone', () => {
  it('is the frame they chose, read once for every card that shows it', async () => {
    const post = { uri: 'chosen.mp4', edit: { ...defaultEdit(20_000), coverAtMs: 4_500 } };
    const [first, second] = await Promise.all([readOwnStill(post), readOwnStill(post)]);
    expect(first).toEqual({ still: 'chosen.mp4' });
    expect(second).toBe(first);
    expect(phone.times).toEqual([4.5]);
    expect(phone.made).toEqual([{ uri: 'chosen.mp4', released: true }]);
  });

  it('never puts much of the file in the memory of an Android phone', async () => {
    phone.os = 'android';
    await readOwnStill({ uri: 'file:///large.mp4', edit: defaultEdit(20_000) });
    expect(phone.made).toEqual([{ uri: 'file:///large.mp4', released: true, readsAhead: FILE_READ_AHEAD_BYTES }]);
  });

  it('is tried again for a file that was not there yet, but not for ever', async () => {
    phone.loads = 'error';
    const post = { uri: 'broken.mp4', edit: defaultEdit(20_000) };
    for (let tries = 0; tries < 5; tries += 1) {
      expect(await readOwnStill(post)).toBeNull();
    }
    expect(phone.made).toHaveLength(3);
    expect(phone.made.every(({ released }) => released)).toBe(true);
  });
});
