// @vitest-environment jsdom
// The Logbook draws "Review videos" anew with each filter, so what it said last has to be there at once.
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';

vi.mock('expo-router', () => ({ router: { push: () => {} } }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../lib/attempts/import-job-state', () => ({ hasFailed: () => false, useImportJob: () => null }));
import { useReviewSummary } from '../open-review';

const waiting = { count: 0 };
const archiveWith = (look: { count: number }) =>
  ({ current: () => true, reviewSummary: async () => ({ count: look.count, bytes: 0 }) }) as unknown as Archive;

it('starts with the last answer, asks again, and never shows that of another account', async () => {
  waiting.count = 12;
  const mine = archiveWith(waiting);
  const first = renderHook(() => useReviewSummary(mine));
  expect(first.result.current.isWaiting).toBe(false);
  await waitFor(() => expect(first.result.current.count).toBe(12));
  first.unmount();

  waiting.count = 0;
  const counts: number[] = [];
  const again = renderHook(() => counts.push(useReviewSummary(mine).count));
  expect(counts[0]).toBe(12);
  await waitFor(() => expect(counts.at(-1)).toBe(0));
  again.unmount();

  const other = archiveWith({ count: 3 });
  const theirs = renderHook(() => useReviewSummary(other).count);
  expect(theirs.result.current).toBe(0);
  theirs.unmount();
});
