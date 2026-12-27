import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { main, snapshotView } = vi.hoisted(() => ({
  main: { queue: [] as (() => void)[], frames: [] as (() => void)[] },
  snapshotView: vi.fn(async () => ({ uri: 'picture', width: 1080, height: 1920 })),
}));
vi.mock('react-native-reanimated', () => ({
  runOnUI: (worklet: () => void) => () => void main.queue.push(worklet),
  runOnJS: (callback: () => void) => callback,
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  VideoCutError: class extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
  snapshotView,
}));

import { takePicture } from '../take-picture';

const VIEW = { current: null };
/** The main thread gets round to what waits for it. */
const catchUp = () => main.queue.splice(0).forEach((work) => work());
const drawFrame = async () => {
  main.frames.splice(0).forEach((frame) => frame());
  await vi.advanceTimersByTimeAsync(0);
};

describe('taking a picture of a view', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (frame: () => void) => main.frames.push(frame));
    Object.assign(main, { queue: [], frames: [] });
    snapshotView.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('waits for the main thread to put the view up and lay it out', async () => {
    const picture = takePicture(VIEW, 1080);
    // Busy with the players that go: as many frames of JS as there may be, none of them counts.
    await vi.advanceTimersByTimeAsync(1_500);
    await drawFrame();
    expect(snapshotView).not.toHaveBeenCalled();
    catchUp();
    await drawFrame();
    expect(snapshotView).not.toHaveBeenCalled();
    await drawFrame();
    expect(snapshotView).toHaveBeenCalledWith(VIEW, { width: 1080 });
    await expect(picture).resolves.toMatchObject({ uri: 'picture' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fails rather than take one of a view that was not drawn', async () => {
    const refused = expect(takePicture(VIEW, 1080)).rejects.toMatchObject({ code: 'ERR_SNAPSHOT' });
    await vi.advanceTimersByTimeAsync(5_000);
    await refused;
    catchUp();
    await drawFrame();
    await drawFrame();
    expect(snapshotView).not.toHaveBeenCalled();
  });
});
