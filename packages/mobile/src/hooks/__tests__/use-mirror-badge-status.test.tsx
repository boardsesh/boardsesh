// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const ctrl = vi.hoisted(() => ({
  getLogbook: vi.fn(async (_climbUuids: string[]) => {}),
  status: null as 'flash' | 'send' | 'attempt' | null,
  ascentStatusCalls: [] as unknown[][],
}));

vi.mock('@boardsesh/board-react', () => ({
  useOptionalBoardActions: () => ({ getLogbook: ctrl.getLogbook }),
}));
vi.mock('../use-ascent-status', () => ({
  useAscentStatus: (...args: unknown[]) => {
    ctrl.ascentStatusCalls.push(args);
    return ctrl.status;
  },
}));

import { useMirrorBadgeStatus, type MirrorBadgeTarget } from '../use-mirror-badge-status';

const target: MirrorBadgeTarget = { boardName: 'tension', climbUuid: 'climb-a', angle: 40, holdsRevisionNumber: 2 };

describe('useMirrorBadgeStatus', () => {
  beforeEach(() => {
    ctrl.getLogbook.mockClear();
    ctrl.status = null;
    ctrl.ascentStatusCalls = [];
  });

  it("loads the target climb's ticks itself, so the badge never waits on another loader", () => {
    renderHook(() => useMirrorBadgeStatus(target));
    expect(ctrl.getLogbook).toHaveBeenCalledWith(['climb-a']);
  });

  it('reads the mirror direction at the target angle and holds version', () => {
    ctrl.status = 'send';
    expect(renderHook(() => useMirrorBadgeStatus(target)).result.current).toBe('send');
    expect(ctrl.ascentStatusCalls.at(-1)).toEqual(['climb-a', 40, true, 2, 'tension']);
  });

  it('loads nothing and shows nothing without a target', () => {
    ctrl.status = 'send';
    expect(renderHook(() => useMirrorBadgeStatus(null)).result.current).toBeNull();
    expect(ctrl.getLogbook).not.toHaveBeenCalled();
  });
});
