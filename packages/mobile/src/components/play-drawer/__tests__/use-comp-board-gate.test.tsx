// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { CompWallSnapshot } from '../wall-control-comp';

// The comp rule's inputs for one board (slice 7 of #8916): staff are never held
// while their role is unknown, however the read is stuck, a phone that cannot
// hear the stream holds nobody, and the phone marked to light the comp's board
// is never held, even when the role read says its account is not staff.

const LIVE: CompWallSnapshot = {
  phase: 'live',
  comp: { uuid: 'comp-1', gymUuid: 'gym-1', boardUuid: 'board-1', categories: [{ status: 'live' }] },
};

const state = vi.hoisted(() => ({
  enabled: true,
  snapshot: null as unknown,
  watchSettled: true,
  fresh: true,
  offline: false,
  lightingCompUuid: null as string | null,
  lightingAskedFor: [] as Array<string | null>,
  authLoading: false,
  authenticated: true,
  roles: { hasData: true, settled: true, comps: [] as Array<{ uuid: string; viewerRole: string | null }> },
  rolesEnabled: [] as boolean[],
}));

vi.mock('../../../lib/comps/use-gym-comps-enabled', () => ({ useGymCompsEnabled: () => state.enabled }));
vi.mock('../../../lib/comps/use-board-comp-watch', () => ({
  useBoardCompWatch: () => ({ snapshot: state.snapshot, settled: state.watchSettled, fresh: state.fresh }),
}));
vi.mock('../../../lib/comps/comp-lighting-device', () => ({
  useLightingCompUuid: (userId: string | null) => {
    state.lightingAskedFor.push(userId);
    return userId ? state.lightingCompUuid : null;
  },
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => state.offline }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: state.authenticated, isLoading: state.authLoading }),
}));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => 'user-1' }));
vi.mock('../../../lib/comps/use-gym-comps', () => ({
  useGymComps: (_gym: string | null, options: { enabled: boolean }) => {
    state.rolesEnabled.push(options.enabled);
    return state.roles;
  },
}));

import { useCompBoardGate } from '../use-comp-wall-control';

const HELD = { compUuid: 'comp-1', gymUuid: 'gym-1', boardUuid: 'board-1' };

beforeEach(() => {
  state.enabled = true;
  state.snapshot = LIVE;
  state.watchSettled = true;
  state.fresh = true;
  state.offline = false;
  state.lightingCompUuid = null;
  state.lightingAskedFor = [];
  state.authLoading = false;
  state.authenticated = true;
  state.roles = { hasData: true, settled: true, comps: [{ uuid: 'comp-1', viewerRole: null }] };
  state.rolesEnabled = [];
});

const gate = () => renderHook(() => useCompBoardGate('board-1')).result.current;

describe('useCompBoardGate', () => {
  it('holds a climber while a category is live', () => {
    expect(gate()).toEqual({ gate: HELD, settled: true, fresh: true });
  });

  it('never holds a judge or a host', () => {
    state.roles.comps = [{ uuid: 'comp-1', viewerRole: 'judge' }];
    expect(gate().gate).toBeNull();
    state.roles.comps = [{ uuid: 'comp-1', viewerRole: 'host' }];
    expect(gate().gate).toBeNull();
  });

  it('keeps staff free while the role read is parked offline with no answer (isLoading already false)', () => {
    state.roles = { hasData: false, settled: true, comps: [] };
    expect(gate()).toEqual({ gate: null, settled: true, fresh: true });
  });

  it('keeps staff free while the role read is still loading, and says it has not settled', () => {
    state.roles = { hasData: false, settled: false, comps: [] };
    expect(gate()).toEqual({ gate: null, settled: false, fresh: true });
  });

  it('fails open when the phone cannot hear the stream: a stale live snapshot holds nobody', () => {
    state.offline = true;
    expect(gate()).toEqual({ gate: null, settled: true, fresh: true });
  });

  it('holds a signed-out phone without asking for roles', () => {
    state.authenticated = false;
    expect(gate().gate).toEqual(HELD);
    expect(state.rolesEnabled.every((enabled) => !enabled)).toBe(true);
  });

  it('is not settled until the board read has answered', () => {
    state.snapshot = null;
    state.watchSettled = false;
    expect(gate()).toEqual({ gate: null, settled: false, fresh: true });
  });

  it('never holds the phone marked to light this comp, even when its climber is not staff', () => {
    state.lightingCompUuid = 'comp-1';
    expect(gate().gate).toBeNull();
    expect(state.lightingAskedFor).toContain('user-1');
  });

  it('holds a phone marked to light another comp', () => {
    state.lightingCompUuid = 'comp-other';
    expect(gate().gate).toEqual(HELD);
  });

  it('says when the snapshot predates the stream reopening', () => {
    state.fresh = false;
    expect(gate()).toEqual({ gate: HELD, settled: true, fresh: false });
  });

  it('reads nothing and holds nothing with the flag off', () => {
    state.enabled = false;
    expect(gate()).toEqual({ gate: null, settled: true, fresh: true });
    expect(state.rolesEnabled.every((enabled) => !enabled)).toBe(true);
    expect(state.lightingAskedFor.every((userId) => userId === null)).toBe(true);
  });
});
