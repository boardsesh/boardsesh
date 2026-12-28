// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { VideoGridFrame } from '../../../lib/which-climb/video-grid-frame';
import { useLightFrame } from '../use-light-frame';

const decode = vi.hoisted(() => vi.fn<(uri: string, atSeconds: number) => Promise<VideoGridFrame>>());
vi.mock('../../../lib/which-climb/video-grid-frame', () => ({ videoGridFrame: decode }));

function frame() {
  const released = vi.fn();
  return { still: { release: released }, released } as unknown as VideoGridFrame & { released: typeof released };
}
const local = { key: 'shared', uri: 'file:///clip.mov' };
function fromLibrary(opened = Promise.resolve({ uri: local.uri })) {
  const release = vi.fn();
  const openVideo = vi.fn(() => ({ opened, release }));
  const archive = { openVideo, current: () => true } as unknown as Archive;
  return { source: { key: 'clip', archive, id: 'one' }, release, openVideo };
}

beforeEach(() => decode.mockReset());
afterEach(cleanup);

describe('frame ownership', () => {
  it('borrows an aligned frame from the editor without reopening the video or releasing its still', () => {
    const { source, openVideo } = fromLibrary();
    const picture = frame();
    const view = renderHook(() => useLightFrame(source, 3, picture));
    expect(view.result.current).toBe(picture);
    view.unmount();
    expect(openVideo).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
    expect(picture.released).not.toHaveBeenCalled();
  });

  it('closes the temporary library file after decoding, including a late frame', async () => {
    const { source, release, openVideo } = fromLibrary();
    const picture = frame();
    let finish!: (next: VideoGridFrame) => void;
    decode.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = renderHook(() => useLightFrame(source, 0.5));
    await waitFor(() => expect(decode).toHaveBeenCalledWith(local.uri, 0.5));
    expect(openVideo).toHaveBeenCalledWith('one', { network: false });
    view.unmount();
    expect(release).not.toHaveBeenCalled();
    await act(async () => finish(picture));
    expect(release).toHaveBeenCalledTimes(1);
    expect(picture.released).toHaveBeenCalledTimes(1);
  });

  it('cancels an unopened lease without starting a decoder', async () => {
    let finish!: (uri: { uri: string }) => void;
    const { source, release } = fromLibrary(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = renderHook(() => useLightFrame(source, 0.5));
    view.unmount();
    expect(release).toHaveBeenCalledTimes(1);
    await act(async () => finish(local));
    expect(decode).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('discards the previous frame when changing the selected time', async () => {
    const first = frame();
    const second = frame();
    decode.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const view = renderHook((atSeconds: number) => useLightFrame(local, atSeconds), { initialProps: 0.04 });
    await waitFor(() => expect(view.result.current).toBe(first));
    view.rerender(0.96);
    expect(view.result.current).toBeUndefined();
    expect(first.released).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(view.result.current).toBe(second));
    view.unmount();
    expect(second.released).toHaveBeenCalledTimes(1);
  });

  it('does not download a cloud-only video or expose a file path', async () => {
    const { source, release } = fromLibrary(Promise.reject(new Error('cloud file')));
    const view = renderHook(() => useLightFrame(source, 0.04));
    await waitFor(() => expect(view.result.current).toBeNull());
    expect(decode).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
