// A cut that dies in the background starts over once the climber is back, also while the system keeps the app
// running with the GPU. Whether the cut may go on away only picks the words; the real screen decides the retry.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VideoCutRequest, VideoCutResult } from '../../../../modules/video-cut/src';

const phone = vi.hoisted(() => ({
  state: 'active' as string,
  listeners: new Set<() => void>(),
  cuts: [] as (() => Promise<VideoCutResult>)[],
}));

vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return phone.state;
    },
    addEventListener: (_event: string, listener: () => void) => {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  cutVideo: vi.fn(() => {
    const next = phone.cuts.shift();
    return next ? next() : Promise.reject(new Error('no cut'));
  }),
  isVideoCutAvailable: () => true,
}));
// Kept running with the GPU the whole time.
vi.mock('../cut-goes-on', () => ({
  cutGoesOnAway: () => true,
  subscribeCutGoesOn: () => () => {},
  useCutGoesOnAway: () => true,
}));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('../../auth-store', () => ({
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../temporary-share-image', () => ({ releaseClip: vi.fn() }));
vi.mock('../kept-videos', () => ({ keptVideos: { sizeOf: vi.fn() } }));

const { cutVideo } = await import('../../../../modules/video-cut/src');
const { cutVideoAgainWhenBack } = await import('../phone-copy');

const setApp = (state: string) => {
  phone.state = state;
  phone.listeners.forEach((listener) => listener());
};

const COPY: VideoCutResult = { uri: 'file:///copy.mp4', seconds: 20, width: 1080, height: 1920, bytes: 9_000_000 };
const REQUEST = { uri: 'file:///picked.mov' } as unknown as VideoCutRequest;

afterEach(() => {
  phone.state = 'active';
  phone.listeners.clear();
  phone.cuts = [];
  vi.mocked(cutVideo).mockClear();
});

describe('a cut with the app kept running in the background', () => {
  it('starts over when the climber is back if iOS stopped it meanwhile', async () => {
    let failFirst = (_error: Error) => {};
    phone.cuts.push(
      () =>
        new Promise((_resolve, reject) => {
          failFirst = reject;
        }),
      async () => COPY,
    );
    const copy = cutVideoAgainWhenBack(REQUEST, { signal: new AbortController().signal, onProgress: vi.fn() });
    await Promise.resolve();
    setApp('background');
    failFirst(new Error('The operation could not be completed'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Still away: it waits for the climber.
    expect(cutVideo).toHaveBeenCalledTimes(1);
    setApp('active');
    await expect(copy).resolves.toEqual(COPY);
    expect(cutVideo).toHaveBeenCalledTimes(2);
  });

  it('is done when the cut finishes in the background', async () => {
    phone.cuts.push(async () => {
      setApp('background');
      return COPY;
    });
    await expect(
      cutVideoAgainWhenBack(REQUEST, { signal: new AbortController().signal, onProgress: vi.fn() }),
    ).resolves.toEqual(COPY);
    expect(cutVideo).toHaveBeenCalledTimes(1);
  });
});
