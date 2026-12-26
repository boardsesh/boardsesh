import { describe, expect, it, vi } from 'vitest';
import {
  VideoLibraryError,
  type LinkedVideo,
  type VideoLink,
  type VideoVersion,
} from '../../../../modules/video-intake/src/library-contract';
import { compareWithBefore, describeGrowth, describeVersion, timed } from '../timings';

vi.mock(
  '../../../../modules/video-intake/src/library',
  () => import('../../../../modules/video-intake/src/library-contract'),
);

const version: VideoVersion = {
  durationMs: 9040,
  width: 1080,
  height: 1920,
  edited: false,
  editedAtMs: null,
  bytes: null,
};
const video = (name: string): LinkedVideo => ({ link: `ph://${name}` as VideoLink, takenMs: 5, version });

describe('the timing page for links', () => {
  it('counts what became of the links, and marks an edit', () => {
    const before = ['a', 'b', 'c', 'd', 'e'].map(video);
    const edited = { ...video('b'), version: { ...version, edited: true } };
    expect(
      compareWithBefore(before, [
        { state: 'here', video: video('a') },
        { state: 'here', video: edited },
        { state: 'gone' },
        { state: 'access' },
        { state: 'unreadable' },
      ]),
    ).toBe('1 same, 1 changed, 1 gone, 1 access, 1 unreadable');
  });

  it('says times and codes only', async () => {
    const lines: string[] = [];
    const say = (line: string) => void lines.push(line);
    await expect(timed(say, 'Open', async () => 3, String)).resolves.toBe(3);
    await expect(timed(say, 'Open', () => Promise.reject(new VideoLibraryError('cloud')))).resolves.toBeNull();
    await expect(timed(say, 'Open', () => Promise.reject(new Error('IMG_1234.MOV')))).resolves.toBeNull();
    expect(lines.map((line) => line.replace(/\d+ ms/, 'N ms'))).toEqual([
      'Open: N ms, 3',
      'Open: cloud after N ms',
      'Open: failed after N ms',
    ]);
  });

  it('describes a video and the room it took', () => {
    expect(describeVersion(version)).toBe('9.0 s, 1080x1920, as filmed');
    expect(describeVersion({ ...version, edited: true, editedAtMs: 1, bytes: 2_000_000 })).toBe(
      '9.0 s, 1080x1920, edited, has an edit time, 2.0 MB',
    );
    expect([describeGrowth(0, 1_500_000), describeGrowth(1_500_000, 0)]).toEqual(['app +1.5 MB', 'app -1.5 MB']);
  });
});
