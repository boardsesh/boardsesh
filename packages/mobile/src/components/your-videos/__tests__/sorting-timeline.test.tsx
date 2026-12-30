// @vitest-environment jsdom
import { act, cleanup, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clipOf, phoneLibrary, playing, press, settled, show, startSorting } from './sorting-source-harness';
import { useSortingSource } from '../use-sorting-source';

const clip = clipOf('one', { link: 'here', durationMs: 12_000, sourceRevision: 1 });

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

it('opens it anew after an edit, and says when it is gone from the phone', async () => {
  const { asked } = phoneLibrary;
  const linked = clipOf('one', { bytes: 1, link: 'here', version: 'first' });
  const shows = await show(linked);
  await act(async () => asked[0].opens('file:///photos/one.mp4'));
  await shows({ next: { ...linked, version: 'second' } });
  expect(asked[0].release).toHaveBeenCalled();
  await act(async () => asked[1].fails('gone'));
  expect(screen.getByText('This video is no longer on this phone.')).toBeTruthy();
  await press('Pick it again');
  expect(asked[2].id).toBe('one');
  cleanup();
  expect(asked[2].release).toHaveBeenCalled();
});

it('says that a file is missing, and opens it once it is there', async () => {
  const missing = clipOf('one', { missing: true });
  const shows = await show(missing);
  expect(screen.getByText('File missing')).toBeTruthy();
  phoneLibrary.uri.mockImplementation((id) => `file:///${id}.mp4`);
  await shows({ next: clipOf('one') });
  expect(playing()).toBe('file:///one.mp4');
});

it('never opens anything for an account that signed out', async () => {
  phoneLibrary.current.mockReturnValue(false);
  await show();
  expect(phoneLibrary.uri).not.toHaveBeenCalled();
});
