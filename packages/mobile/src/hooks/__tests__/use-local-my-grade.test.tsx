// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { enqueue, runMigrations, stampLocalUserId, writeSyncedClimbOpinion } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { useLocalMyGrade } from '../use-local-my-grade';
import { useMyGrade } from '../use-my-grade';

let db: TestSqliteDb;
let client: QueryClient;
vi.mock('../../db', () => ({ getDatabaseHandle: () => db }));
vi.mock('../../providers/feature-flags-provider', () => ({ useOfflineDownloadsEnabled: () => true }));
vi.mock('../../lib/local-user-id', () => ({ readLocalUserId: async () => 'owner' }));
vi.mock('../use-personal-grades', () => ({ usePersonalGradesActive: () => true }));
vi.mock('@boardsesh/board-react', () => ({
  useOptionalBoardActions: () => ({ boardName: 'kilter' }),
  useOptionalBoardLogbook: () => ({ logbookByClimbAngle: new Map(), fetchedLogbookClimbUuids: new Set(['problem']) }),
  logbookClimbAngleKey: (climbUuid: string, angle: number) => `${climbUuid}:${angle}`,
}));

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'owner');
});

afterEach(() => {
  client.clear();
  db.close();
});

it('reads a Kilter grade without a tick and respects a pending withdrawal', async () => {
  const key = { boardType: 'kilter', climbUuid: 'problem', angle: 40 };
  const changedAt = '2026-08-01T00:00:00Z';
  await writeSyncedClimbOpinion(db, 'owner', {
    ...key,
    quality: null,
    ratingUpdatedAt: null,
    difficulty: 22,
    difficultyUpdatedAt: changedAt,
  });
  const { result } = renderHook(() => useLocalMyGrade('problem', 'kilter', 40, true, false), { wrapper });
  await waitFor(() => expect(result.current).toEqual({ difficulty: 22, climbedAt: changedAt }));
  await enqueue(
    db,
    'boardsesh_ticks',
    'update',
    {
      ...key,
      difficultyEdited: true,
      difficulty: null,
      opinionAt: '2026-09-01T00:00:00Z',
    },
    'clear',
  );
  await act(async () => client.invalidateQueries({ queryKey: ['localTicks', 'problem'] }));
  await waitFor(() => expect(result.current).toBeNull());
});

it('stops using an old local tick when the fetched logbook is empty', async () => {
  await db.runAsync(`INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, difficulty, climbed_at)
    VALUES ('tick', 'owner', 'kilter', 'problem', 40, 18, '2026-01-01T00:00:00Z')`);
  const { result, rerender } = renderHook(
    (fallback: boolean) => useLocalMyGrade('problem', 'kilter', 40, true, fallback),
    {
      initialProps: true,
      wrapper,
    },
  );
  await waitFor(() => expect(result.current?.difficulty).toBe(18));
  rerender(false);
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(result.current).toBeUndefined();
});

it.each(['delete', 'move'])(
  'drops a queue grade after a last-tick %s without receiving another search row',
  async (change) => {
    const key = { boardType: 'kilter', climbUuid: 'problem', angle: 40 };
    const changedAt = '2026-08-01T00:00:00Z';
    const withdrawnAt = '2026-08-02T00:00:00Z';
    const standalone = { ...key, quality: null, ratingUpdatedAt: null, difficulty: 22, difficultyUpdatedAt: changedAt };
    await writeSyncedClimbOpinion(db, 'owner', standalone);
    const { result } = renderHook(() => useMyGrade('problem', 40, { rowDifficulty: 22, localFallback: true }), {
      wrapper,
    });
    await waitFor(() => expect(result.current).toEqual({ status: 'set', difficultyId: 22, climbedAt: changedAt }));
    if (change === 'move') {
      await enqueue(
        db,
        'boardsesh_ticks',
        'update',
        { ...key, angle: 45, vacatedAngle: 40, opinionAt: withdrawnAt },
        'move',
      );
    } else {
      await writeSyncedClimbOpinion(db, 'owner', { ...standalone, difficulty: null, difficultyUpdatedAt: withdrawnAt });
    }
    await act(async () => client.invalidateQueries({ queryKey: ['localTicks'] }));
    await waitFor(() => expect(result.current).toEqual({ status: 'none' }));
  },
);
