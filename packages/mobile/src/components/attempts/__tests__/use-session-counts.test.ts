// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { notifyArchive } from '../../../lib/attempts/changes';
import { showImport, type ImportJob } from '../../../lib/attempts/import-job-state';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useSessionCounts } from '../use-session-counts';

const session = { id: 'evening', startedAt: 1_000, endedAt: 9_000 };
const sessionVideos = vi.fn();
const archive = { current: () => true, sessionVideos } as unknown as Archive;
const job = (phase: ImportJob['phase']): ImportJob => ({ archive, phase, total: 2, landed: [], repeats: 0, slots: [] });
const has = (waiting: number, saved: number) => sessionVideos.mockResolvedValue({ waiting, saved });
const open = () => renderHook(() => useSessionCounts(archive, session)).result;
const says = (counts: ReturnType<typeof open>, waiting: number, saved: number) =>
  waitFor(() => expect(counts.current).toEqual({ waiting, saved }));

beforeEach(() => {
  sessionVideos.mockReset();
  has(3, 0);
});
afterEach(() => {
  cleanup();
  showImport(null);
});

it('reads them again after a change to the library', async () => {
  const counts = open();
  await says(counts, 3, 0);
  // They sorted two of them.
  has(1, 2);
  act(notifyArchive);
  await says(counts, 1, 2);
  expect(sessionVideos).toHaveBeenCalledTimes(2);
  expect(sessionVideos).toHaveBeenLastCalledWith(session);
});

it('reads them again when an import ends, without a change to the library', async () => {
  showImport(job('importing'));
  const counts = open();
  await says(counts, 3, 0);
  // The last one is noted as from this session only after the library said that it came in.
  has(4, 0);
  act(() => showImport(job('done')));
  await says(counts, 4, 0);
  // Putting the news away changes nothing more.
  act(() => showImport(null));
  expect(sessionVideos).toHaveBeenCalledTimes(2);
});
