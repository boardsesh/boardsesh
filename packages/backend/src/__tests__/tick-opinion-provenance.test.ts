import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { boardClimbs, boardseshTicks } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';

vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => undefined),
}));
vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));
vi.mock('../services/analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

const userId = 'user-123';
const owner: ConnectionContext = { connectionId: 'opinion-provenance', isAuthenticated: true, userId };
const climb = { boardType: 'moonboard', climbUuid: 'OPINION-PROVENANCE' };
const attempt = {
  ...climb,
  angle: 40,
  status: 'attempt' as const,
  climbedAt: '2025-04-01T10:00:00Z',
  attemptCount: 2,
  quality: 4,
  difficulty: 17,
  isBenchmark: false,
  isMirror: false,
  comment: '',
};

function storedTicks() {
  return db
    .select({ angle: boardseshTicks.angle, managed: boardseshTicks.opinionManaged })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.climbUuid, climb.climbUuid));
}

describe('opinion history eligibility during a rolling deploy', () => {
  beforeAll(async () => {
    await db.insert(boardClimbs).values({
      uuid: climb.climbUuid,
      boardType: climb.boardType,
      layoutId: 1,
      name: 'Provenance',
      setterUsername: 'setter',
      frames: 'p1r1',
      isListed: true,
    });
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.delete(boardseshTicks).where(eq(boardseshTicks.climbUuid, climb.climbUuid));
  });

  it.each(['off', 'write', 'read'])('records the mode at insertion even for untouched prefills in %s', async (mode) => {
    const input = { ...attempt, uuid: randomUUID(), qualityEdited: false, difficultyEdited: false };
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', mode);
    await tickMutations.saveTick(undefined, { input }, owner);
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'read');
    await tickMutations.saveTick(undefined, { input }, owner);
    expect(await storedTicks()).toEqual([{ angle: 40, managed: mode !== 'off' }]);
  });

  it('marks every legacy twin only when a live edit moves the angle', async () => {
    const uuid = randomUUID();
    const twin = { ...attempt, userId, origin: 'aurora_pull' as const, auroraType: 'bids' as const };
    await db.insert(boardseshTicks).values([
      { ...twin, uuid, auroraId: 'aurora-a' },
      { ...twin, uuid: randomUUID(), auroraId: 'aurora-b' },
    ]);
    const edit = (input: { comment?: string; angle?: number }) =>
      tickMutations.updateTick(undefined, { uuid, input }, owner);
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'off');
    await edit({ angle: 25 });
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'write');
    await edit({ comment: 'Note only' });
    await edit({ angle: 25 });
    expect(await storedTicks()).toEqual(Array(2).fill({ angle: 25, managed: false }));
    await edit({ angle: 40 });
    await edit({ comment: 'Still managed' });
    expect(await storedTicks()).toEqual(Array(2).fill({ angle: 40, managed: true }));
  });
});
