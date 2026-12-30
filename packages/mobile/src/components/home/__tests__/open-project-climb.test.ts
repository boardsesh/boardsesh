import { beforeEach, describe, expect, it, vi } from 'vitest';

const open = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: open }));

const { openProjectClimb } = await import('../open-project-climb');

beforeEach(() => vi.clearAllMocks());

describe('openProjectClimb', () => {
  it('opens the climb at the angle it was last tried, on its own board', () => {
    const deps = { openPlayDrawer: vi.fn(), router: { push: vi.fn() } };
    const latest = {
      climbUuid: 'climb-1',
      boardType: 'kilter',
      angle: 45,
      difficulty: 20,
      status: 'attempt' as const,
      attemptCount: 3,
      climbedAt: '2026-12-01T10:00:00Z',
    };
    openProjectClimb(
      { latest: latest as never, tries: 3, sessions: 1, lastTriedMs: 0 },
      { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: [1, 20] },
      deps,
    );
    const ref = { kind: 'ref', climbUuid: 'climb-1', boardType: 'kilter', layoutId: 1, angle: 45 };
    expect(open.mock.calls).toEqual([[{ ...ref, sizeId: 10, setIds: '1,20' }, deps]]);
  });
});
