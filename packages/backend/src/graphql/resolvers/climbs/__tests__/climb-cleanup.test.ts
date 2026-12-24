import { describe, expect, it, vi } from 'vite-plus/test';
import { hostedBetaVideos } from '@boardsesh/db/schema';
import { deleteClimbDependentRows, groupClimbUuidsByBoardType } from '../climb-cleanup';

function makeMockTx() {
  const deleteCalls: Array<{ table: unknown; args: unknown[] }> = [];
  const whereUpdate = vi.fn().mockResolvedValue(undefined);
  const setUpdate = vi.fn().mockReturnValue({ where: whereUpdate });
  const tx = {
    update: vi.fn().mockReturnValue({ set: setUpdate }),
    delete: vi.fn().mockImplementation((table: unknown) => {
      const call = { table, args: [] as unknown[] };
      deleteCalls.push(call);
      return {
        where: vi.fn().mockImplementation((...args: unknown[]) => {
          call.args = args;
          return Promise.resolve(undefined);
        }),
      };
    }),
  };
  return { tx, deleteCalls, setUpdate, whereUpdate };
}

describe('deleteClimbDependentRows', () => {
  it('deletes board_climb_stats, board_climb_stats_history, and board_beta_links for the given climbs', async () => {
    const { tx, deleteCalls } = makeMockTx();

    await deleteClimbDependentRows(tx as never, 'kilter', ['climb-1', 'climb-2']);

    expect(deleteCalls).toHaveLength(3);
    // Each delete's WHERE predicate must have been built (not skipped) — a
    // condition arg was passed through for every call.
    for (const call of deleteCalls) {
      expect(call.args).toHaveLength(1);
    }
  });

  it('detaches hosted videos so the cleanup worker can delete their files after commit', async () => {
    const { tx, setUpdate, whereUpdate } = makeMockTx();

    await deleteClimbDependentRows(tx as never, 'kilter', ['climb-1', 'climb-2']);

    expect(tx.update).toHaveBeenCalledExactlyOnceWith(hostedBetaVideos);
    expect(setUpdate).toHaveBeenCalledExactlyOnceWith({ userId: null });
    expect(whereUpdate).toHaveBeenCalledExactlyOnceWith(expect.anything());
  });

  it('is a no-op when given no climb uuids', async () => {
    const { tx, deleteCalls } = makeMockTx();

    await deleteClimbDependentRows(tx as never, 'kilter', []);

    expect(tx.delete).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
    expect(deleteCalls).toHaveLength(0);
  });
});

describe('groupClimbUuidsByBoardType', () => {
  it('groups uuids under their board type, preserving per-group order', () => {
    const grouped = groupClimbUuidsByBoardType([
      { boardType: 'kilter', uuid: 'a' },
      { boardType: 'tension', uuid: 'b' },
      { boardType: 'kilter', uuid: 'c' },
    ]);

    expect(Array.from(grouped.entries())).toEqual([
      ['kilter', ['a', 'c']],
      ['tension', ['b']],
    ]);
  });

  it('returns an empty map for an empty input', () => {
    const grouped = groupClimbUuidsByBoardType([]);

    expect(grouped.size).toBe(0);
  });
});
