import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbVideoPlayback } from '../../../lib/video-post/climb-video-requests';
import { batchLinks } from '../link-batches';

const MINUTE = 60_000;
const ids = Array.from({ length: 25 }, (_, index) => `video-${index + 1}`);
const refused = (code: string) =>
  Object.assign(new Error('no'), { response: { status: 200, errors: [{ message: 'no', extensions: { code } }] } });

let serial = 0;
const linksOf = (id: string): ClimbVideoPlayback => ({
  hlsUrl: `https://videos/${id}.m3u8?${(serial += 1)}`,
  mp4Url: '',
  posterUrl: '',
  expiresAt: '',
});
function server(after = (id: string): readonly string[] => ids.slice(ids.indexOf(id) + 1)) {
  const one = vi.fn(async (id: string) => linksOf(id));
  const many = vi.fn(async (asked: readonly string[]) => asked.map((id) => ({ id, playback: linksOf(id) })));
  return { one, many, ask: batchLinks({ one, many, after }) };
}

beforeEach(() => {
  serial = 0;
  vi.useFakeTimers();
});
afterEach(() => void vi.useRealTimers());

describe('links for a few videos at once', () => {
  it('asks once for ten videos, and again at the eleventh', async () => {
    const { one, many, ask } = server();
    for (const id of ids.slice(0, 11)) {
      expect((await ask(id)).hlsUrl).toContain(`/${id}.m3u8`);
    }
    expect(many.mock.calls).toEqual([[ids.slice(0, 10)], [ids.slice(10, 20)]]);
    expect(one).not.toHaveBeenCalled();
  });

  it('asks for the one video when nothing comes after it', async () => {
    const { one, many, ask } = server(() => []);
    await ask('video-1');
    expect([one.mock.calls, many.mock.calls]).toEqual([[['video-1']], []]);
  });

  it('hands links out once: whoever asks again wants new ones', async () => {
    const { ask } = server();
    const first = await ask('video-1');
    expect((await ask('video-1')).hlsUrl).not.toBe(first.hlsUrl);
  });

  it('hands out none that are too old to last until the page renews them', async () => {
    const { many, ask } = server();
    await ask('video-1');
    vi.advanceTimersByTime(4 * MINUTE - 1);
    await ask('video-2');
    expect(many).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await ask('video-3');
    expect(many.mock.calls[1]).toEqual([ids.slice(2, 12)]);
  });

  it('waits for an answer that is on its way instead of asking twice', async () => {
    const { one, many, ask } = server();
    const both = await Promise.all([ask('video-1'), ask('video-2')]);
    expect(both.map(({ hlsUrl }) => hlsUrl.split('?')[0])).toEqual([
      'https://videos/video-1.m3u8',
      'https://videos/video-2.m3u8',
    ]);
    expect([many.mock.calls.length, one.mock.calls.length]).toEqual([1, 0]);
  });

  it('asks by itself for a video that is missing from the answer, which says why, and only for that one', async () => {
    const { one, many, ask } = server();
    many.mockImplementation(async (asked) =>
      asked.flatMap((id) => (['video-1', 'video-3'].includes(id) ? [] : { id, playback: linksOf(id) })),
    );
    one.mockRejectedValueOnce(refused('CLIMB_VIDEO_UNAVAILABLE'));
    await expect(ask('video-1')).rejects.toThrow('no');
    await ask('video-2');
    await ask('video-3');
    expect([many.mock.calls.length, one.mock.calls]).toEqual([1, [['video-1'], ['video-3']]]);
    await ask('video-4');
    vi.advanceTimersByTime(5 * MINUTE);
    await ask('video-2');
    expect(many.mock.calls[1][0]).not.toContain('video-3');
  });

  it('asks by itself for one that is missing now, also when it has old links of it', async () => {
    const { one, many, ask } = server();
    await ask('video-1');
    vi.advanceTimersByTime(5 * MINUTE);
    many.mockImplementation(async (asked) =>
      asked.flatMap((id) => (id === 'video-5' ? [] : { id, playback: linksOf(id) })),
    );
    await ask('video-3');
    await ask('video-5');
    expect([many.mock.calls.length, one.mock.calls]).toEqual([2, [['video-5']]]);
  });

  it('asks one at a time from a server that does not know the question, and tries it once', async () => {
    const { one, many, ask } = server();
    many.mockRejectedValue(refused('GRAPHQL_VALIDATION_FAILED'));
    const both = await Promise.all([ask('video-1'), ask('video-2')]);
    await ask('video-3');
    expect(both).toHaveLength(2);
    expect([many.mock.calls.length, one.mock.calls]).toEqual([1, [['video-1'], ['video-2'], ['video-3']]]);
  });

  it('says it when they are offline, and asks for all of them again after that', async () => {
    const { one, many, ask } = server();
    many.mockRejectedValueOnce(new Error('offline'));
    await expect(ask('video-1')).rejects.toThrow('offline');
    expect(one).not.toHaveBeenCalled();
    await ask('video-1');
    expect(many.mock.calls).toEqual([[ids.slice(0, 10)], [ids.slice(0, 10)]]);
  });
});
