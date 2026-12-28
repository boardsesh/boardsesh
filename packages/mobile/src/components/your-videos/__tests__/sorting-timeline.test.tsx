// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { settled } from './sorting-harness';
import { phoneLibrary, read, startSorting } from './sorting-review';
import { useSortingSource } from '../use-sorting-source';

const { clip } = read('one', { link: 'here', durationMs: 12_000, sourceRevision: 1 });

beforeEach(() => {
  startSorting();
  phoneLibrary.uri.mockReturnValue(null);
});
afterEach(cleanup);

function nextOpening(durationMs: number, slowMotionDurationMs?: number) {
  const release = vi.fn();
  vi.spyOn(phoneLibrary.archive, 'openVideo').mockReturnValueOnce({
    opened: Promise.resolve({ uri: 'file:///movie.mp4', isCopy: false, durationMs, slowMotionDurationMs }),
    onProgress: () => {},
    release,
  });
  return release;
}

async function preview(playbackMs?: number) {
  const { result } = renderHook(() =>
    useSortingSource(phoneLibrary.archive, clip, {
      kept: null,
      isWanted: true,
      splitRetry: playbackMs === undefined ? 'scan' : 'preview',
      playbackMs,
    }),
  );
  await settled();
  return result;
}

it.each([
  [12_000, undefined],
  [9000, undefined],
  [9000, 12_001],
  [9001, 12_000],
])('keeps a different opening out of the verified 9s preview (%i, %s)', async (duration, listed) => {
  const release = nextOpening(duration, listed);
  const result = await preview(9000);
  expect(result.current.watchable).toBeNull();
  const notice = result.current.notice;
  if (!notice || notice === 'loading') {
    throw new Error('Expected a timing warning');
  }
  expect(notice.words).toBe('Length differs');
  nextOpening(9000, 12_000);
  await act(async () => notice.tryAgain?.());
  expect(release).toHaveBeenCalledOnce();
  expect(result.current.watchable?.seconds).toBe(9);
});

it('keeps the entire verified movie in the preview when Photos rounds down', async () => {
  nextOpening(12_050);
  const result = await preview(12_050);
  expect(result.current.watchable?.seconds).toBe(12.05);
});

it('holds manual splits to the same limit as the cutter when a scan could not open the file', async () => {
  nextOpening(11_998);
  const result = await preview();
  expect(result.current.watchable).toBeNull();
  expect(result.current.notice).toEqual({ words: 'Length differs' });
});
