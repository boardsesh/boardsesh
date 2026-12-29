// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { startImport } from '../../../lib/attempts/import-job';
import { useReviewClips } from '../use-review-clips';

const { open, start, none, gate, ask, noRoom } = vi.hoisted(() => ({
  open: vi.fn(),
  start: vi.fn(),
  none: class extends Error {},
  gate: { pass: vi.fn() },
  ask: vi.fn(),
  noRoom: vi.fn(),
}));
const counted = vi.hoisted(() => vi.fn());
const other = vi.hoisted(() => ({ isBusy: false }));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: counted }));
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
  isImportBusy: () => other.isBusy,
  isClaimed: () => false,
  isImporting: () => false,
  hasFailed: () => false,
}));

const archive = { key: 'this-login', current: () => true, reviewClips: async () => [] } as unknown as Archive;
const visit = () => renderHook(() => useReviewClips({ archive, mode: 'add', surface: 'logbook' }, true, () => {}));

beforeEach(() => {
  vi.resetAllMocks();
  other.isBusy = false;
  gate.pass.mockResolvedValue({ kind: 'link' });
  noRoom.mockResolvedValue(false);
  start.mockImplementation(async (_: Archive, pick: Parameters<typeof startImport>[1]) => {
    await pick(
      () => true,
      () => {},
    );
    return 'started';
  });
});
afterEach(cleanup);

it('asks for the videos of this login only', async () => {
  visit();
  await waitFor(() => expect(open).toHaveBeenCalled());
  expect(open.mock.calls).toEqual([
    [
      {
        archive,
        way: { kind: 'link' },
        ask,
        wanted: expect.any(Function),
        isHere: expect.any(Function),
        onPicked: expect.any(Function),
      },
    ],
  ]);
});

it('is opening from the first frame until the picked videos are in the list', async () => {
  let isIn = false;
  const videos = { ...archive, reviewClips: async () => (isIn ? [{ id: 'one' }] : []) } as unknown as Archive;
  start.mockImplementation(async () => {
    isIn = true;
    return 'started';
  });
  const drawn: [boolean, number][] = [];
  const { result } = renderHook(() => {
    const inbox = useReviewClips({ archive: videos, mode: 'add', surface: 'logbook' }, true, () => {});
    drawn.push([inbox.isOpening, inbox.clips.length]);
    return inbox;
  });
  await waitFor(() => expect(result.current.isOpening).toBe(false));
  expect(drawn[0]).toEqual([true, 0]);
  // Never a frame that is done opening and has nothing to show.
  expect(drawn).not.toContainEqual([false, 0]);
});

it('stops opening after a failure, so there is something to tap', async () => {
  open.mockRejectedValue(new Error('copy'));
  const { result } = visit();
  await waitFor(() => expect(result.current.error).toBe('attempts.importFailed'));
  expect(result.current.isOpening).toBe(false);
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

it('counts one import started, from where it was opened', async () => {
  visit();
  await waitFor(() => expect(open).toHaveBeenCalled());
  expect(counted.mock.calls).toEqual([[{ name: 'Video Import Started', properties: { surface: 'logbook' } }]]);
});

it('says that another import is running', async () => {
  other.isBusy = true;
  start.mockResolvedValue(false);
  const { result } = visit();
  await waitFor(() => expect(result.current.error).toBe('bulk.arriving.busy'));
  expect(result.current.isOpening).toBe(false);
});

it('says nothing about an import when the answer was no for another reason', async () => {
  start.mockResolvedValue(false);
  const { result } = visit();
  await waitFor(() => expect(result.current.isOpening).toBe(false));
  expect(result.current.error).toBeUndefined();
});

it('leaves out the videos that this visit is not about, and keeps ones that arrive later', async () => {
  const waiting = [{ id: 'mine' }, { id: 'theirs' }, { id: 'new' }];
  const videos = { ...archive, reviewClips: async () => waiting } as unknown as Archive;
  const hidden = new Set(['theirs']);
  const { result } = renderHook(() =>
    useReviewClips({ archive: videos, mode: 'resume', surface: 'library', hidden }, true, () => {}),
  );
  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.clips.map(({ id }) => id)).toEqual(['mine', 'new']);
});
