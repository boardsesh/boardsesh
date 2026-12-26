// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import { useAttempts } from '../use-attempts';

vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 1 }));
const project = { boardName: 'tension', climbUuid: 'climb' } as AttemptProject;

describe('My attempts pagination', () => {
  it('loads one page per end event, ignoring late answers from an old filter', async () => {
    let delayed!: (clips: Attempt[]) => void;
    const list = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Attempt[]>((resolve) => {
            delayed = resolve;
          }),
      )
      .mockResolvedValueOnce(Array.from({ length: 40 }, (_, index) => ({ id: String(index) })))
      .mockResolvedValueOnce([{ id: 'next' }]);
    const archive = { list, current: () => true, angles: async () => [20, 45] } as unknown as Archive;
    const view = renderHook((filters) => useAttempts(archive, project, filters), { initialProps: { angle: 20 } });
    view.rerender({ angle: 45 });
    await waitFor(() => expect(view.result.current.clips).toHaveLength(40));
    await act(async () => {
      delayed([{ id: 'stale' } as Attempt]);
      await Promise.all([view.result.current.next(), view.result.current.next()]);
    });
    expect(list).toHaveBeenCalledTimes(3);
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ angle: 45, offset: 40 }));
    expect(view.result.current.clips).toHaveLength(41);
    expect(view.result.current.clips.at(-1)?.id).toBe('next');
    view.unmount();
  });
});
