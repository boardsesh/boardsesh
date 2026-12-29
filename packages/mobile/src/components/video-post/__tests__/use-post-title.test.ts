// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { VideoPlayer } from 'expo-video';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePostTitle } from '../use-post-title';

const reads = vi.hoisted(() => ({
  postTitleReader: vi.fn(),
  readPostTitle: vi.fn<() => Promise<boolean>>(),
}));
vi.mock(import('../../../lib/video-post/read-post-title'), async (load) => ({ ...(await load()), ...reads }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
const video = {
  uri: 'file:///local.mp4',
  player: {} as VideoPlayer,
  name: 'Fried cookies',
  ready: true,
  trim: { startMs: 0, endMs: 20000 },
};
function show(initialProps: Parameters<typeof usePostTitle>[0] = video) {
  return renderHook(usePostTitle, { initialProps });
}
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(301);
    await vi.dynamicImportSettled();
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  reads.postTitleReader.mockReturnValue(vi.fn());
  reads.readPostTitle.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the original footage reminder on Post', () => {
  it('dismisses it for this video and climb through further trim edits', async () => {
    const { result, rerender } = show();
    expect(result.current).toBeUndefined();
    await settle();
    expect(result.current).toBeTypeOf('function');
    act(() => result.current?.());
    rerender({ ...video, trim: { ...video.trim, startMs: 4000 } });
    await settle();
    expect(result.current).toBeUndefined();
    expect(reads.readPostTitle).toHaveBeenCalledOnce();
    rerender({ ...video, uri: 'file:///other.mp4' });
    expect(result.current).toBeUndefined();
    await settle();
    expect(result.current).toBeTypeOf('function');
  });
  it('does not move the reminder or reopen frames for an unrelated end trim', async () => {
    const { result, rerender } = show();
    await settle();
    rerender({ ...video, trim: { ...video.trim, endMs: 15000 } });
    expect(result.current).toBeTypeOf('function');
    await settle();
    expect(reads.readPostTitle).toHaveBeenCalledOnce();
  });
  it('discards a previous read after changing the trim', async () => {
    const old = Promise.withResolvers<boolean>();
    reads.readPostTitle.mockReturnValueOnce(old.promise).mockResolvedValueOnce(false);
    const { result, rerender } = show();
    await settle();
    rerender({ ...video, trim: { ...video.trim, startMs: 4100 } });
    await act(async () => old.resolve(true));
    await settle();
    expect(result.current).toBeUndefined();
    expect(reads.readPostTitle).toHaveBeenCalledTimes(2);
  });
  it('presents an existing batch match immediately and clears it when trimmed away', async () => {
    const props = { ...video, captionedTrim: video.trim };
    const { result, rerender } = show(props);
    expect(result.current).toBeTypeOf('function');
    await settle();
    expect(reads.readPostTitle).not.toHaveBeenCalled();
    reads.readPostTitle.mockResolvedValue(false);
    rerender({ ...props, trim: { ...video.trim, startMs: 5000 } });
    expect(result.current).toBeUndefined();
    await settle();
    expect(result.current).toBeUndefined();
  });
  it('does no work on remote, unfocused or unreadable video or an old build', async () => {
    const { result, rerender } = show({ ...video, uri: 'https://example.invalid/video' });
    await settle();
    rerender({ ...video, ready: false });
    await settle();
    reads.postTitleReader.mockReturnValue(null);
    rerender(video);
    await settle();
    expect(reads.readPostTitle).not.toHaveBeenCalled();
    expect(result.current).toBeUndefined();
  });
});
