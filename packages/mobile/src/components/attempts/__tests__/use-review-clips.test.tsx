// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useReviewClips } from '../use-review-clips';

const { open, start, none } = vi.hoisted(() => ({ open: vi.fn(), start: vi.fn(), none: class extends Error {} }));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../open-intake', () => ({ openIntake: open, hadNoPicker: (error: unknown) => error instanceof none }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../lib/attempts/import-job', () => ({ startImport: start, stopImport: () => {} }));
vi.mock('../../../lib/attempts/import-job-state', () => ({
  useImportJob: () => null,
  isImporting: () => false,
  hasFailed: () => false,
}));

const archive = { key: 'this-login', current: () => true, reviewClips: async () => [] } as unknown as Archive;
const visit = () => renderHook(() => useReviewClips({ archive, mode: 'add' }, true, () => {}));

beforeEach(() => {
  vi.resetAllMocks();
  start.mockImplementation(async (_: Archive, pick: (wanted: () => boolean) => Promise<unknown>) => {
    await pick(() => true);
    return 'started';
  });
});
afterEach(cleanup);

it('asks for the videos of this login only', async () => {
  visit();
  await waitFor(() => expect(open).toHaveBeenCalled());
  expect(open.mock.calls).toEqual([['this-login', expect.any(Function)]]);
});

it('blames free space only when files were being copied', async () => {
  open.mockRejectedValue(new none());
  const { result, unmount } = visit();
  await waitFor(() => expect(result.current.error).toBe('bulk.arriving.noPicker'));
  unmount();
  open.mockRejectedValue(new Error('copy'));
  const again = visit();
  await waitFor(() => expect(again.result.current.error).toBe('attempts.importFailed'));
});
