// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useReviewClips } from '../use-review-clips';

const { open, start, none, gate, ask, noRoom } = vi.hoisted(() => ({
  open: vi.fn(),
  start: vi.fn(),
  none: class extends Error {},
  gate: { pass: vi.fn() },
  ask: vi.fn(),
  noRoom: vi.fn(),
}));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../open-intake', () => ({
  openIntake: open,
  hadNoPicker: (error: unknown) => error instanceof none,
  hadNoRoom: noRoom,
}));
vi.mock('../use-import-gate', () => ({ useImportGate: () => gate }));
vi.mock('../use-link-questions', () => ({ useLinkQuestions: () => ask }));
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
  gate.pass.mockResolvedValue({ kind: 'link' });
  noRoom.mockResolvedValue(false);
  start.mockImplementation(async (_: Archive, pick: (wanted: () => boolean) => Promise<unknown>) => {
    await pick(() => true);
    return 'started';
  });
});
afterEach(cleanup);

it('asks for the videos of this login only', async () => {
  visit();
  await waitFor(() => expect(open).toHaveBeenCalled());
  expect(open.mock.calls).toEqual([
    [{ archive, way: { kind: 'link' }, ask, wanted: expect.any(Function), isHere: expect.any(Function) }],
  ]);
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

it('opens nothing when they go back before the picker, and leaves the screen', async () => {
  gate.pass.mockResolvedValue(null);
  const { result } = visit();
  await waitFor(() => expect(result.current.cancelled).toBe(true));
  expect(start).not.toHaveBeenCalled();
});

it('says that the phone keeps no more links', async () => {
  open.mockRejectedValue(new none());
  noRoom.mockResolvedValue(true);
  const { result } = visit();
  await waitFor(() => expect(result.current.error).toBe('linked.room'));
});
