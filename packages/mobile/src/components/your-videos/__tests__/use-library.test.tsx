// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewSession } from '../../../lib/attempts/review-session';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import { EVERYTHING, type LibraryFilter } from '../library-filter';
import { useLibrary } from '../use-library';

const { library } = vi.hoisted(() => ({ library: { revision: 1 } }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => library.revision }));

const project = { boardName: 'tension', climbUuid: 'climb', tickUuid: 'log' } as AttemptProject;
const SENDS: LibraryFilter = { ...EVERYTHING, show: 'sends' };
const someClips = (count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => ({ id: String(from + index) }) as Attempt);

const list = vi.fn<Archive['list']>();
const extent = vi.fn();
const archive = { list, extent, current: () => true } as unknown as Archive;
const open = (scope: AttemptProject | null = project, session?: ReviewSession) =>
  renderHook((filter: LibraryFilter) => useLibrary(archive, scope, filter, session), { initialProps: EVERYTHING });

beforeEach(() => {
  library.revision = 1;
  list.mockReset();
  extent.mockReset().mockResolvedValue({ count: 0, angles: [] });
});

describe('the videos of the library', () => {
  it('reads one page each time the end comes up', async () => {
    list.mockResolvedValueOnce(someClips(40)).mockResolvedValueOnce(someClips(1, 40));
    const { result } = open();
    await waitFor(() => expect(result.current.clips).toHaveLength(40));
    await act(async () => {
      await Promise.all([result.current.next(), result.current.next()]);
    });
    expect(list).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ climbUuid: 'climb', offset: 40 }));
    expect(result.current.clips).toHaveLength(41);
    expect(result.current.hasMore).toBe(false);
  });

  it('reads and counts one session, whichever climbs it has', async () => {
    const session = { id: 's1', startedAt: 1, endedAt: 2 };
    list.mockResolvedValue(someClips(3));
    extent.mockResolvedValue({ count: 3, angles: [40] });
    const { result } = open(null, session);
    await waitFor(() => expect([result.current.clips.length, result.current.extent.count]).toEqual([3, 3]));
    expect(list.mock.calls[0][0]).toMatchObject({ session });
    expect(list.mock.calls[0][0]).not.toHaveProperty('climbUuid');
    expect(extent).toHaveBeenCalledWith({ session });
  });

  it('ignores a late answer for the filter before', async () => {
    let answerLate!: (clips: Attempt[]) => void;
    list
      .mockImplementationOnce(() => new Promise((resolve) => (answerLate = resolve)))
      .mockResolvedValueOnce(someClips(2, 100));
    const { result, rerender } = open();
    rerender(SENDS);
    await waitFor(() => expect(result.current.isSettled).toBe(true));
    await act(async () => answerLate(someClips(5)));
    expect(result.current.clips.map(({ id }) => id)).toEqual(['100', '101']);
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'send' }));
  });

  it('reads again as many as are on the screen after a change, and keeps them there until then', async () => {
    list.mockResolvedValueOnce(someClips(40)).mockResolvedValueOnce(someClips(40, 40));
    const { result, rerender } = open(null);
    await waitFor(() => expect(result.current.clips).toHaveLength(40));
    await act(async () => {
      await result.current.next();
    });
    expect(result.current.clips).toHaveLength(80);
    const lengths: number[] = [];
    list.mockImplementation(async ({ limit = 0, offset = 0 }) => {
      lengths.push(result.current.clips.length);
      return someClips(Math.min(limit, 79 - offset), offset);
    });
    library.revision = 2;
    rerender(EVERYTHING);
    await waitFor(() => expect(result.current.clips).toHaveLength(79));
    expect(new Set(lengths)).toEqual(new Set([80]));
  });

  it('says so when the library cannot be read, and reads it again on request', async () => {
    list.mockRejectedValueOnce(new Error('locked')).mockResolvedValueOnce(someClips(3));
    const { result } = open();
    await waitFor(() => expect(result.current.hasFailed).toBe(true));
    expect(result.current.isLoading).toBe(false);
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.clips).toHaveLength(3));
    expect(result.current.hasFailed).toBe(false);
  });

  it('counts the climb and its angles whatever the filter is', async () => {
    extent.mockResolvedValue({ count: 9, angles: [40, 45] });
    list.mockResolvedValue([]);
    const { result, rerender } = open();
    await waitFor(() => expect(result.current.extent).toEqual({ count: 9, angles: [40, 45] }));
    rerender(SENDS);
    await waitFor(() => expect(result.current.isSettled).toBe(true));
    expect(result.current.extent.count).toBe(9);
    expect(extent).toHaveBeenCalledTimes(1);
  });
});
