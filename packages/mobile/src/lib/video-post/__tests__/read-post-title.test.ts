import type { VideoPlayer, VideoThumbnail } from 'expo-video';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attempt } from '../../attempts/types';
import type { Archive } from '../../attempts/use-archive';
import { checkSavedTitle, readPostTitle } from '../read-post-title';

const createVideoPlayer = vi.hoisted(() => vi.fn());
vi.mock('expo-video', () => ({ createVideoPlayer }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const trim = { startMs: 3000, endMs: 14500 };
const clip = { ...trim, id: 'video' } as Attempt;
const frame = () => {
  const release = vi.fn();
  return { still: { width: 720, height: 1280, release } as unknown as VideoThumbnail, release };
};
function makePlayer() {
  const player = {
    status: 'readyToPlay',
    release: vi.fn(),
    addListener: vi.fn(() => ({ remove: vi.fn() })),
    generateThumbnailsAsync: vi
      .fn<VideoPlayer['generateThumbnailsAsync']>()
      .mockImplementation(async () => [frame().still]),
  };
  return { player: player as unknown as VideoPlayer, mocks: player, generate: player.generateThumbnailsAsync };
}
const archiveFor = (uri = 'file:///video.mp4') => {
  const release = vi.fn();
  const openVideo = vi.fn(() => ({ opened: Promise.resolve({ uri }), release }));
  const archive = { openVideo, current: () => true } as unknown as Archive;
  return { archive, openVideo, release };
};

beforeEach(() => createVideoPlayer.mockReset());

describe('two moments from the selected trim', () => {
  it.each([
    [14500, 4],
    [3500, 3.25],
  ])('stays inside the video ending at %i', async (endMs, later) => {
    const { player, generate } = makePlayer();
    const inspect = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await readPostTitle(player, { ...trim, endMs }, inspect, new AbortController().signal)).toBe(true);
    expect(generate.mock.calls.map(([seconds]) => seconds)).toEqual([[3], [later]]);
    for (const [still] of inspect.mock.calls) {
      expect(still.release).toHaveBeenCalledOnce();
    }
  });
  it('ignores decoded frames outside the trim, including its exclusive end', async () => {
    const { player, generate } = makePlayer();
    const before = frame();
    const after = frame();
    generate
      .mockResolvedValueOnce([Object.assign(before.still, { actualTime: 2.99 })])
      .mockResolvedValueOnce([Object.assign(after.still, { actualTime: 14.5 })]);
    const inspect = vi.fn().mockResolvedValue(true);
    expect(await readPostTitle(player, trim, inspect, new AbortController().signal)).toBe(false);
    expect(inspect).not.toHaveBeenCalled();
    expect(before.release).toHaveBeenCalledOnce();
    expect(after.release).toHaveBeenCalledOnce();
  });
  it('stops on a match and never reads an invalid trim', async () => {
    const { player, generate } = makePlayer();
    const signal = new AbortController().signal;
    expect(await readPostTitle(player, { ...trim, endMs: 3000 }, async () => true, signal)).toBe(false);
    expect(await readPostTitle(player, trim, async () => true, signal)).toBe(true);
    expect(generate).toHaveBeenCalledOnce();
  });
  it('releases oversized or unreadable frames and tolerates unavailable recognition', async () => {
    const { player, generate } = makePlayer();
    const first = frame();
    const second = frame();
    generate
      .mockResolvedValueOnce([Object.assign(first.still, { height: 2048 })])
      .mockResolvedValueOnce([second.still]);
    const inspect = vi.fn().mockRejectedValue(new Error('not readable'));
    expect(await readPostTitle(player, trim, inspect, new AbortController().signal)).toBe(false);
    expect(inspect).toHaveBeenCalledOnce();
    expect(first.release).toHaveBeenCalledOnce();
    expect(second.release).toHaveBeenCalledOnce();
  });
});

describe('local batch reads', () => {
  it('never opens a player for a remote file or an expired archive', async () => {
    const { archive, release } = archiveFor('https://example.invalid/video');
    const signal = new AbortController().signal;
    expect(await checkSavedTitle(archive, clip, async () => true, signal)).toBe(false);
    expect(release).toHaveBeenCalledOnce();
    Object.assign(archive, { current: () => false });
    expect(await checkSavedTitle(archive, clip, async () => true, signal)).toBe(false);
    expect(createVideoPlayer).not.toHaveBeenCalled();
  });
  it('releases a player still loading when the optional read times out', async () => {
    const { mocks: player } = makePlayer();
    Object.assign(player, { status: 'loading' });
    createVideoPlayer.mockReturnValue(player);
    const { archive, release } = archiveFor();
    const controller = new AbortController();
    const result = checkSavedTitle(archive, clip, async () => true, controller.signal);
    await vi.waitFor(() => expect(player.addListener).toHaveBeenCalled());
    controller.abort();
    expect(await result).toBe(false);
    expect(player.release).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });
  it('keeps the file through native work, then releases it before opening the next one', async () => {
    const { mocks: player } = makePlayer();
    const second = makePlayer().mocks;
    createVideoPlayer.mockReturnValueOnce(player).mockReturnValueOnce(second);
    const { archive, release, openVideo } = archiveFor();
    const controller = new AbortController();
    const pending = Promise.withResolvers<boolean>();
    const inspect = vi.fn(() => pending.promise);
    const first = checkSavedTitle(archive, clip, inspect, controller.signal);
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledOnce());
    const next = checkSavedTitle(archive, clip, async () => true, new AbortController().signal);
    controller.abort();
    expect(openVideo).toHaveBeenCalledWith(clip.id, { network: false });
    expect(openVideo).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
    pending.resolve(true);
    expect(await first).toBe(false);
    expect(await next).toBe(true);
    expect(release).toHaveBeenCalledTimes(2);
    expect(player.release).toHaveBeenCalledOnce();
    expect(second.release).toHaveBeenCalledOnce();
  });
});
