import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { transactionWithAfterCommit } from '../../db/after-commit';
import {
  invalidateBoardDirectories,
  invalidateBoardEdit,
  invalidateBoardWrite,
  invalidateGymEdit,
  invalidateSprayWallEdit,
  invalidateDirectory,
  invalidateGymAndWallDirectories,
} from '../directory-revalidation';

const { request, warn, queue } = vi.hoisted(() => ({
  request: vi.fn<typeof fetch>(),
  warn: vi.fn(),
  queue: vi.fn<(effect: () => void) => boolean>(),
}));

vi.mock('../../db/client', () => ({
  db: { transaction: async (work: (tx: object) => Promise<unknown>) => work({}) },
  queueDatabaseEffect: queue,
}));
vi.mock('../../utils/logger', () => ({ logger: { warn } }));

describe('public directory cache invalidation', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', request);
    vi.stubEnv('REVALIDATE_SECRET', 'fixture');
    vi.stubEnv('BOARDSESH_WEB_URL', 'https://www.example.org');
    request.mockResolvedValue(new Response(null, { status: 204 }));
    queue.mockReturnValue(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it('coalesces wall movements and gym deletion until commit and sends only directory keys', async () => {
    await transactionWithAfterCommit(async (tx) => {
      invalidateBoardDirectories(tx, { boardType: 'spray', gymId: null }, true);
      invalidateBoardDirectories(tx, { boardType: 'kilter', gymId: 123 });
      invalidateGymAndWallDirectories(tx);
      expect(request).not.toHaveBeenCalled();
    });
    expect(request).toHaveBeenCalledTimes(2);
    for (const group of ['gyms', 'spraywalls']) {
      expect(request).toHaveBeenCalledWith('https://www.example.org/api/internal/revalidate-marketing', {
        method: 'POST',
        body: JSON.stringify({ group }),
        headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: expect.any(AbortSignal),
      });
    }
  });

  it('skips unrendered fields, unpublished draft edits and empty saves', async () => {
    await transactionWithAfterCommit(async (tx) => {
      const board = { boardType: 'spray', gymId: 123 };
      invalidateBoardEdit(tx, { board, mutation: 'discardSprayWallVersion' });
      invalidateBoardEdit(tx, { board, mutation: 'setSprayWallRenderSettings' });
      invalidateBoardEdit(tx, { board, mutation: 'updateBoard', fields: [] });
      invalidateGymEdit(tx, { name: 'Brooklyn', logoUrl: null }, { name: 'Brooklyn' });
      invalidateSprayWallEdit(tx, { isPublic: true }, { description: 'gym' });
      invalidateSprayWallEdit(tx, { isPublic: false }, { name: 'private wall' });
    });
    expect(request).not.toHaveBeenCalled();
  });

  it('purges only the spray directory on wall privacy, location and publication changes', async () => {
    const board = { boardType: 'spray', gymId: 456 };
    for (const mutation of ['publishSprayWallVersion', 'commitSprayWallVersion']) {
      await transactionWithAfterCommit(async (tx) => invalidateBoardEdit(tx, { board, mutation }));
    }
    await transactionWithAfterCommit(async (tx) =>
      invalidateBoardWrite(tx, { ...board, deletedAt: null, isPublic: true }, { hideLocation: true }),
    );
    await transactionWithAfterCommit(async (tx) =>
      invalidateSprayWallEdit(tx, { isPublic: true }, { isPublic: false }),
    );
    expect(request).toHaveBeenCalledTimes(4);
    expect(request.mock.calls.every(([, init]) => init?.body === '{"group":"spraywalls"}')).toBe(true);
  });

  it('purges both directories on gym unlisting and only gyms for a catalogue angle', async () => {
    await transactionWithAfterCommit(async (tx) => invalidateGymEdit(tx, { isListed: false }, undefined));
    await transactionWithAfterCommit(async (tx) =>
      invalidateBoardEdit(tx, {
        board: { boardType: 'kilter', gymId: 123 },
        mutation: 'updateBoard',
        fields: ['angle'],
      }),
    );
    expect(request.mock.calls.map(([, init]) => init?.body)).toEqual([
      '{"group":"gyms"}',
      '{"group":"spraywalls"}',
      '{"group":"gyms"}',
    ]);
  });

  it.each(['isPublic', 'isUnlisted', 'layoutId', 'sizeId'])(
    'refreshes linked gym cards when %s changes',
    async (field) => {
      const board = { boardType: 'kilter', gymId: 123, deletedAt: null, isPublic: true };
      await transactionWithAfterCommit(async (tx) =>
        invalidateBoardEdit(tx, { board, mutation: 'updateBoard', fields: [field] }),
      );
      const next = field.endsWith('Id') ? 2 : field === 'isUnlisted';
      await transactionWithAfterCommit(async (tx) => invalidateBoardWrite(tx, board, { [field]: next }));
      await transactionWithAfterCommit(async (tx) =>
        invalidateBoardWrite(tx, { ...board, gymId: null }, { [field]: next }),
      );
      expect(request.mock.calls.map(([, init]) => init?.body)).toEqual(['{"group":"gyms"}', '{"group":"gyms"}']);
    },
  );

  it('updates the gym directory when a metadata change implicitly restores a linked board', async () => {
    await transactionWithAfterCommit(async (tx) =>
      invalidateBoardWrite(
        tx,
        { boardType: 'kilter', gymId: 67, deletedAt: new Date(), isPublic: true },
        { name: 'New', deletedAt: null },
      ),
    );
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][1]?.body).toBe('{"group":"gyms"}');
  });

  it('sends no notifications for a rolled back transaction', async () => {
    await expect(
      transactionWithAfterCommit(async (tx) => {
        invalidateGymAndWallDirectories(tx);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(request).not.toHaveBeenCalled();
  });

  it('waits for the outer delegated transaction, even after a nested commit', async () => {
    queue.mockReturnValue(true);
    await transactionWithAfterCommit(async (tx) => {
      invalidateBoardDirectories(tx, { boardType: 'spray', gymId: null });
    });
    expect(request).not.toHaveBeenCalled();
    expect(queue).toHaveBeenCalledOnce();
    queue.mock.calls[0][0]();
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][1]?.body).toBe('{"group":"spraywalls"}');
  });

  it('does not invalidate for an unlinked catalogue board or unconfigured web service', async () => {
    await transactionWithAfterCommit(async (tx) => {
      invalidateBoardDirectories(tx, { boardType: 'kilter', gymId: null });
    });
    vi.stubEnv('REVALIDATE_SECRET', '');
    invalidateGymAndWallDirectories();
    expect(request).not.toHaveBeenCalled();
  });

  it('reports rejected and failed notifications without logging credentials or failing the write', async () => {
    request.mockRejectedValueOnce(new Error('fixture')).mockResolvedValueOnce(new Response(null, { status: 502 }));
    invalidateDirectory('gyms');
    invalidateDirectory('gyms');
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('fixture');
    expect(JSON.stringify(warn.mock.calls)).toContain('502');
  });
});
