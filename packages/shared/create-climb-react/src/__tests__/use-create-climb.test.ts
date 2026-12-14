import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { buildInitialFrames } from '../helpers';
import { useCreateClimb, framesReducer, HISTORY_LIMIT } from '../use-create-climb';
import type { FramesHistory, FramesSnapshot } from '../use-create-climb';
import type { LitUpHoldsMap } from '@boardsesh/shared-schema';

vi.mock('@boardsesh/board-constants/hold-states', async () => {
  const actual = await vi.importActual<typeof import('@boardsesh/board-constants/hold-states')>(
    '@boardsesh/board-constants/hold-states',
  );
  return {
    ...actual,
    HOLD_STATE_MAP: {
      woods: actual.HOLD_STATE_MAP.woods,
      spray: actual.HOLD_STATE_MAP.spray,
      kilter: {
        42: { name: 'STARTING', color: '#00FF00', displayColor: '#00FF00' },
        43: { name: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' },
        44: { name: 'FINISH', color: '#FF00FF', displayColor: '#FF00FF' },
        45: { name: 'FOOT', color: '#FFA500', displayColor: '#FFA500' },
      },
      tension: {
        1: { name: 'STARTING', color: '#00FF00', displayColor: '#00FF00' },
        2: { name: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' },
        3: { name: 'FINISH', color: '#FF00FF', displayColor: '#FF00FF' },
        4: { name: 'FOOT', color: '#FFA500', displayColor: '#FFA500' },
      },
      moonboard: {
        1: { name: 'STARTING', color: '#00FF00', displayColor: '#00FF00' },
        2: { name: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' },
        3: { name: 'FINISH', color: '#FF00FF', displayColor: '#FF00FF' },
      },
    },
    STATE_TO_PRIMARY_CODE: {
      woods: actual.STATE_TO_PRIMARY_CODE.woods,
      spray: actual.STATE_TO_PRIMARY_CODE.spray,
      kilter: { STARTING: 42, HAND: 43, FINISH: 44, FOOT: 45 },
      tension: { STARTING: 1, HAND: 2, FINISH: 3, FOOT: 4 },
      moonboard: { STARTING: 42, HAND: 43, FINISH: 44 },
    },
  };
});

describe('useCreateClimb', () => {
  it('roundtrips all four Woods roles, including hold zero', () => {
    const encoded = 'p0r4p1r2p2r3p3r1';
    const { result } = renderHook(() =>
      useCreateClimb('woods', { initialFrames: buildInitialFrames(encoded, 'woods') }),
    );
    expect(result.current.generateFramesString()).toBe(encoded);
    expect(result.current.litUpHoldsMap[0].state).toBe('STARTING');
    expect(result.current.litUpHoldsMap[3].state).toBe('FOOT');
  });

  describe('initial state', () => {
    it('has empty holdsMap and a single frame', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      expect(result.current.litUpHoldsMap).toEqual({});
      expect(result.current.frameCount).toBe(1);
      expect(result.current.currentFrameIndex).toBe(0);
      expect(result.current.totalHolds).toBe(0);
      expect(result.current.startingCount).toBe(0);
      expect(result.current.finishCount).toBe(0);
      expect(result.current.isValid).toBe(false);
    });
  });

  describe('setHoldState', () => {
    it('sets a hold to STARTING', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });

      expect(result.current.litUpHoldsMap[100]).toEqual({
        state: 'STARTING',
        color: '#00FF00',
        displayColor: '#00FF00',
      });
    });

    it('sets a hold to HAND', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'HAND');
      });

      expect(result.current.litUpHoldsMap[100].state).toBe('HAND');
      expect(result.current.litUpHoldsMap[100].color).toBe('#00FFFF');
    });

    it('sets a hold to FOOT', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'FOOT');
      });

      expect(result.current.litUpHoldsMap[100].state).toBe('FOOT');
      expect(result.current.litUpHoldsMap[100].color).toBe('#FFA500');
    });

    it('sets a hold to FINISH', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'FINISH');
      });

      expect(result.current.litUpHoldsMap[100].state).toBe('FINISH');
      expect(result.current.litUpHoldsMap[100].color).toBe('#FF00FF');
    });

    it('changes a hold from one state to another', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.setHoldState(100, 'FOOT');
      });

      expect(result.current.litUpHoldsMap[100].state).toBe('FOOT');
    });

    it('OFF removes the hold from the map', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      expect(result.current.totalHolds).toBe(1);

      act(() => {
        result.current.setHoldState(100, 'OFF');
      });

      expect(result.current.litUpHoldsMap[100]).toBeUndefined();
      expect(result.current.totalHolds).toBe(0);
    });

    it('only edits the active frame, not other frames in the route', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });
      act(() => {
        result.current.setHoldState(200, 'HAND');
      });

      // Frame 1 (active) has both holds; frame 0 is untouched.
      expect(Object.keys(result.current.litUpHoldsMap).sort()).toEqual(['100', '200']);
      act(() => {
        result.current.prevFrame();
      });
      expect(Object.keys(result.current.litUpHoldsMap)).toEqual(['100']);
    });
  });

  describe('max state limits', () => {
    it('refuses to add a third STARTING hold when 2 already exist', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.setHoldState(200, 'STARTING');
      });
      expect(result.current.startingCount).toBe(2);

      act(() => {
        result.current.setHoldState(300, 'STARTING');
      });

      expect(result.current.litUpHoldsMap[300]).toBeUndefined();
      expect(result.current.startingCount).toBe(2);
    });

    it('refuses to add a third FINISH hold when 2 already exist', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'FINISH');
      });
      act(() => {
        result.current.setHoldState(200, 'FINISH');
      });
      expect(result.current.finishCount).toBe(2);

      act(() => {
        result.current.setHoldState(300, 'FINISH');
      });

      expect(result.current.litUpHoldsMap[300]).toBeUndefined();
    });

    it('allows re-selecting the same state on a hold already at the limit', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.setHoldState(200, 'STARTING');
      });
      // Re-set hold 100 to STARTING — should not no-op since it's already there.
      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });

      expect(result.current.litUpHoldsMap[100].state).toBe('STARTING');
      expect(result.current.startingCount).toBe(2);
    });
  });

  describe('generateFramesString', () => {
    it('produces correct format for kilter holds', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });

      const frames = result.current.generateFramesString();
      expect(frames).toBe('p100r42');
    });

    it('produces correct format for multiple holds', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.setHoldState(200, 'HAND');
      });

      const frames = result.current.generateFramesString();
      expect(frames).toContain('p100r42');
      expect(frames).toContain('p200r43');
    });

    it('returns empty string when no holds', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      const frames = result.current.generateFramesString();
      expect(frames).toBe('');
    });

    it('encodes a multi-frame route with delta frames', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });
      act(() => {
        result.current.setHoldState(200, 'HAND');
      });

      expect(result.current.generateFramesString()).toBe('p100r42,"p200r43');
    });
  });

  describe('currentFrameBleString', () => {
    it('only encodes the active frame, never multi-frame syntax', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });
      act(() => {
        result.current.setHoldState(200, 'HAND');
      });

      expect(result.current.currentFrameBleString()).toBe('p100r42p200r43');
      act(() => {
        result.current.prevFrame();
      });
      expect(result.current.currentFrameBleString()).toBe('p100r42');
    });
  });

  describe('resetHolds', () => {
    it('clears all holds', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.setHoldState(200, 'HAND');
      });
      expect(result.current.totalHolds).toBe(2);

      act(() => {
        result.current.resetHolds();
      });

      expect(result.current.litUpHoldsMap).toEqual({});
      expect(result.current.totalHolds).toBe(0);
      expect(result.current.startingCount).toBe(0);
      expect(result.current.finishCount).toBe(0);
      expect(result.current.isValid).toBe(false);
    });

    it('collapses a multi-frame route back to a single empty frame', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });
      expect(result.current.frameCount).toBe(2);

      act(() => {
        result.current.resetHolds();
      });

      expect(result.current.frameCount).toBe(1);
      expect(result.current.currentFrameIndex).toBe(0);
    });
  });

  describe('derived counts', () => {
    it('totalHolds counts correctly', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.setHoldState(200, 'HAND');
      });
      act(() => {
        result.current.setHoldState(300, 'FOOT');
      });

      expect(result.current.totalHolds).toBe(3);
    });

    it('startingCount is correct', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.setHoldState(200, 'STARTING');
      });

      expect(result.current.startingCount).toBe(2);
    });

    it('finishCount is correct', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'FINISH');
      });

      expect(result.current.finishCount).toBe(1);
    });

    it('isValid is true when holds > 0', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      expect(result.current.isValid).toBe(false);

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });

      expect(result.current.isValid).toBe(true);
    });

    it('are computed over the union of every frame, not just the active one', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });
      act(() => {
        result.current.setHoldState(100, 'OFF');
      });
      act(() => {
        result.current.setHoldState(200, 'FINISH');
      });

      // Frame 0: {100: STARTING}. Frame 1 (active): {200: FINISH}. Neither
      // frame alone has both, but the route as a whole does.
      expect(result.current.startingCount).toBe(1);
      expect(result.current.finishCount).toBe(1);
      expect(result.current.totalHolds).toBe(2);
      expect(result.current.isValid).toBe(true);
    });

    it('allows publishing when the same hold has start and finish roles in different frames', () => {
      const initialFrames: LitUpHoldsMap[] = [
        { 100: { state: 'STARTING', color: '#00FF00', displayColor: '#00FF00' } },
        { 100: { state: 'FINISH', color: '#FF00FF', displayColor: '#FF00FF' } },
      ];

      const { result } = renderHook(() => useCreateClimb('kilter', { initialFrames }));

      // The flattened union contains only the later FINISH state. Publish
      // validity must inspect every frame or it loses the earlier STARTING role.
      expect(result.current.startingCount).toBe(0);
      expect(result.current.finishCount).toBe(1);
      expect(result.current.canPublish).toBe(true);
    });
  });

  // A spray wall's holds come off it. A remix is seeded from the parent's frames,
  // which still name every hold the climb was set on, so the ids that a reset
  // removed have to be dropped here — the editor cannot draw them (no placement,
  // so no ring) or let anyone tap them off (no target), yet they would count
  // toward `startingCount`, `finishCount` and `isValid`, and Save would publish a
  // climb born broken.
  describe('availableHoldIds', () => {
    const PARENT_FRAMES: LitUpHoldsMap[] = [
      {
        100: { state: 'STARTING', color: '#00FF00', displayColor: '#00FF00' },
        200: { state: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' },
        300: { state: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' },
        400: { state: 'FINISH', color: '#FF00FF', displayColor: '#FF00FF' },
      },
    ];

    it('drops seeded holds that are no longer on the wall', () => {
      // 200 and 300 came off in a reset.
      const { result } = renderHook(() =>
        useCreateClimb('kilter', { initialFrames: PARENT_FRAMES, availableHoldIds: new Set([100, 400]) }),
      );

      expect(Object.keys(result.current.litUpHoldsMap).sort()).toEqual(['100', '400']);
      expect(result.current.totalHolds).toBe(2);
      expect(result.current.startingCount).toBe(1);
      expect(result.current.finishCount).toBe(1);
    });

    it('leaves a catalogue-board fork untouched when no set is given', () => {
      // The whole reason this is opt-in: a Kilter hold is bolted on at the
      // factory, so "which ids exist" has no answer worth asking and every
      // seeded hold is real.
      const { result } = renderHook(() => useCreateClimb('kilter', { initialFrames: PARENT_FRAMES }));

      expect(Object.keys(result.current.litUpHoldsMap).sort()).toEqual(['100', '200', '300', '400']);
      expect(result.current.totalHolds).toBe(4);
    });

    it('applies across every frame of a multi-frame seed', () => {
      const frames: LitUpHoldsMap[] = [
        { 100: { state: 'STARTING', color: '#00FF00', displayColor: '#00FF00' } },
        { 300: { state: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' } },
      ];

      const { result } = renderHook(() =>
        useCreateClimb('kilter', { initialFrames: frames, availableHoldIds: new Set([100]) }),
      );

      expect(result.current.frameCount).toBe(2);
      act(() => {
        result.current.nextFrame();
      });
      expect(result.current.litUpHoldsMap).toEqual({});
    });

    // Editing a published climb seeds through `loadFrames` once the row arrives,
    // not through `initialFrames`. The server refuses any save of a spray climb
    // that still names a removed hold, so an edit that kept them could never be
    // saved and the climber had no way to tap them off (#6024).
    it('drops holds no longer on the wall when an edit loads its frames', () => {
      const { result } = renderHook(() => useCreateClimb('kilter', { availableHoldIds: new Set([100, 400]) }));

      act(() => {
        result.current.loadFrames(PARENT_FRAMES);
      });

      expect(Object.keys(result.current.litUpHoldsMap).sort()).toEqual(['100', '400']);
      expect(result.current.totalHolds).toBe(2);
      expect(result.current.generateFramesString()).toBe('p100r42p400r44');
    });

    it('keeps missing local selections until acknowledged after a cold restore', () => {
      const { result } = renderHook(() => useCreateClimb('spray', { availableHoldIds: new Set([100, 400]) }));
      act(() =>
        result.current.restoreWorkingFrames([
          PARENT_FRAMES[0],
          { 200: PARENT_FRAMES[0][200], 500: { state: 'OFF', color: '', displayColor: '' } },
        ]),
      );

      expect(result.current.missingHoldIds).toEqual([200, 300]);
      expect(result.current.frames[1]).toEqual({ 200: PARENT_FRAMES[0][200] });
      expect(result.current.canSave).toBe(false);
      expect(result.current.canPublish).toBe(false);
      act(() => result.current.removeMissingHolds());
      expect(result.current.frames).toEqual([{ 100: PARENT_FRAMES[0][100], 400: PARENT_FRAMES[0][400] }, {}]);
      expect(result.current.canSave).toBe(true);
      expect(result.current.canPublish).toBe(true);
    });

    it('keeps frames, the active frame and undo when holds are added', () => {
      const { result, rerender } = renderHook(
        ({ available }: { available: ReadonlySet<number> }) =>
          useCreateClimb('kilter', { availableHoldIds: available }),
        { initialProps: { available: new Set([100, 400]) } },
      );
      act(() => result.current.setHoldState(100, 'STARTING'));
      act(() => result.current.duplicateFrame());
      const loadFramesBefore = result.current.loadFrames;
      const framesBefore = result.current.frames;

      rerender({ available: new Set([100, 200, 400]) });

      expect(result.current.frames).toBe(framesBefore);
      expect(result.current.currentFrameIndex).toBe(1);
      expect(result.current.canUndo).toBe(true);
      expect(result.current.loadFrames).toBe(loadFramesBefore);
      act(() => result.current.setHoldState(200, 'HAND'));
      expect(result.current.litUpHoldsMap[200].state).toBe('HAND');
      act(() => result.current.undo());
      expect(result.current.frames).toEqual(framesBefore);
    });

    it('retains missing paint and blocks Save until removal is acknowledged', () => {
      const { result, rerender } = renderHook(
        ({ available }: { available: ReadonlySet<number> }) =>
          useCreateClimb('kilter', { availableHoldIds: available }),
        { initialProps: { available: new Set([100, 200, 400]) } },
      );
      act(() => result.current.loadFrames(PARENT_FRAMES));
      act(() => result.current.duplicateFrame());
      act(() => result.current.setHoldState(200, 'FOOT'));
      act(() => result.current.undo());

      rerender({ available: new Set([100, 400]) });
      expect(result.current.missingHoldCount).toBe(1);
      expect(result.current.litUpHoldsMap[200]).toBeDefined();
      expect(result.current.canSave).toBe(false);
      expect(result.current.canPublish).toBe(false);
      expect(result.current.currentFrameIndex).toBe(1);

      act(() => result.current.removeMissingHolds());
      expect(result.current.missingHoldCount).toBe(0);
      expect(result.current.canPublish).toBe(true);
      expect(result.current.frameCount).toBe(2);
      act(() => result.current.redo());
      expect(result.current.litUpHoldsMap[200]).toBeUndefined();
      act(() => result.current.undo());
      expect(result.current.litUpHoldsMap[200]).toBeUndefined();
    });

    it('keeps every loaded hold on a catalogue board', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.loadFrames(PARENT_FRAMES);
      });

      expect(Object.keys(result.current.litUpHoldsMap).sort()).toEqual(['100', '200', '300', '400']);
    });
  });

  describe('initialFrames', () => {
    it('works with a single initial frame', () => {
      const initialFrames = [
        {
          100: { state: 'STARTING' as const, color: '#00FF00', displayColor: '#00FF00' },
          200: { state: 'HAND' as const, color: '#00FFFF', displayColor: '#00FFFF' },
        },
      ];

      const { result } = renderHook(() => useCreateClimb('kilter', { initialFrames }));

      expect(result.current.litUpHoldsMap).toEqual(initialFrames[0]);
      expect(result.current.frameCount).toBe(1);
      expect(result.current.totalHolds).toBe(2);
      expect(result.current.startingCount).toBe(1);
      expect(result.current.isValid).toBe(true);
    });

    it('preserves frame separation across multiple initial frames', () => {
      const initialFrames: LitUpHoldsMap[] = [
        { 100: { state: 'STARTING', color: '#00FF00', displayColor: '#00FF00' } },
        { 200: { state: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' } },
      ];

      const { result } = renderHook(() => useCreateClimb('kilter', { initialFrames }));

      expect(result.current.frameCount).toBe(2);
      expect(result.current.litUpHoldsMap).toEqual(initialFrames[0]);
      act(() => {
        result.current.nextFrame();
      });
      expect(result.current.litUpHoldsMap).toEqual(initialFrames[1]);
    });

    it('drops initial holds whose state cannot be saved for the board', () => {
      const initialFrames = [
        {
          100: { state: 'STARTING' as const, color: '#00FF00', displayColor: '#00FF00' },
          200: { state: 'FOOT' as const, color: '#FFA500', displayColor: '#FFA500' },
        },
      ];

      const { result } = renderHook(() => useCreateClimb('moonboard', { initialFrames }));

      expect(result.current.litUpHoldsMap).toEqual({
        100: { state: 'STARTING', color: '#00FF00', displayColor: '#00FF00' },
      });
      expect(result.current.generateFramesString()).toBe('p100r42');
    });

    // A seeded map is the only way to reach the role-table read at all: with an
    // empty map the filter callback never runs. That made an unknown board a
    // remix/edit-ONLY crash, thrown from the useReducer lazy initialiser — i.e.
    // during render, where nothing can catch it (#3804). 'decoy' is a real
    // BoardName that this file's STATE_TO_PRIMARY_CODE mock deliberately omits.
    it('seeds no holds for a board missing from the role table instead of throwing', () => {
      const initialFrames = [
        {
          100: { state: 'STARTING' as const, color: '#00FF00', displayColor: '#00FF00' },
          200: { state: 'HAND' as const, color: '#00FFFF', displayColor: '#00FFFF' },
        },
      ];

      const { result } = renderHook(() => useCreateClimb('decoy', { initialFrames }));

      expect(result.current.litUpHoldsMap).toEqual({});
      expect(result.current.totalHolds).toBe(0);
      expect(result.current.isValid).toBe(false);
    });
  });

  describe('loadHolds / loadFrames', () => {
    it('loadHolds replaces the entire holds map with a single frame', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });

      const next = {
        200: { state: 'HAND' as const, color: '#00FFFF', displayColor: '#00FFFF' },
        300: { state: 'FINISH' as const, color: '#FF00FF', displayColor: '#FF00FF' },
      };
      act(() => {
        result.current.loadHolds(next);
      });

      expect(result.current.frameCount).toBe(1);
      expect(result.current.litUpHoldsMap).toEqual(next);
      expect(result.current.litUpHoldsMap[100]).toBeUndefined();
    });

    it('drops loaded holds whose state cannot be saved for the board', () => {
      const { result } = renderHook(() => useCreateClimb('moonboard'));

      act(() => {
        result.current.loadHolds({
          100: { state: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' },
          200: { state: 'FOOT', color: '#FFA500', displayColor: '#FFA500' },
        });
      });

      expect(result.current.litUpHoldsMap).toEqual({
        100: { state: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' },
      });
      expect(result.current.generateFramesString()).toBe('p100r43');
    });

    it('loadFrames replaces the whole sequence, preserving frame separation', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });

      const next: LitUpHoldsMap[] = [
        { 200: { state: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' } },
        { 300: { state: 'FINISH', color: '#FF00FF', displayColor: '#FF00FF' } },
      ];
      act(() => {
        result.current.loadFrames(next);
      });

      expect(result.current.frameCount).toBe(2);
      expect(result.current.currentFrameIndex).toBe(0);
      expect(result.current.litUpHoldsMap).toEqual(next[0]);
    });
  });

  describe('tension board', () => {
    it('uses tension state codes', () => {
      const { result } = renderHook(() => useCreateClimb('tension'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });

      const frames = result.current.generateFramesString();
      expect(frames).toBe('p100r1');
    });
  });

  describe('frame navigation', () => {
    it('duplicateFrame inserts a copy right after the active frame and moves there', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });

      expect(result.current.frameCount).toBe(2);
      expect(result.current.currentFrameIndex).toBe(1);
      expect(result.current.litUpHoldsMap[100].state).toBe('STARTING');
    });

    it('deleteFrame is a no-op with only one frame', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.deleteFrame();
      });

      expect(result.current.frameCount).toBe(1);
      expect(result.current.litUpHoldsMap[100]).toBeDefined();
    });

    it('deleteFrame removes the active frame and clamps the index', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });
      act(() => {
        result.current.setHoldState(200, 'HAND');
      });
      // Now on frame 1 ({100, 200}); deleting it should land back on frame 0.
      act(() => {
        result.current.deleteFrame();
      });

      expect(result.current.frameCount).toBe(1);
      expect(result.current.currentFrameIndex).toBe(0);
      expect(Object.keys(result.current.litUpHoldsMap)).toEqual(['100']);
    });

    it('nextFrame / prevFrame clamp at the ends and are not undoable', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.prevFrame();
      });
      expect(result.current.currentFrameIndex).toBe(0);
      expect(result.current.canUndo).toBe(false);

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });
      act(() => {
        result.current.nextFrame();
      });
      expect(result.current.currentFrameIndex).toBe(1);

      act(() => {
        result.current.goToFrame(99);
      });
      expect(result.current.currentFrameIndex).toBe(1);
    });
  });

  describe('undo / redo', () => {
    it('starts with nothing to undo or redo', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      expect(result.current.canUndo).toBe(false);
      expect(result.current.canRedo).toBe(false);
    });

    it('paint -> undo -> redo round-trips', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      expect(result.current.canUndo).toBe(true);
      expect(result.current.canRedo).toBe(false);

      act(() => {
        result.current.undo();
      });
      expect(result.current.litUpHoldsMap[100]).toBeUndefined();
      expect(result.current.totalHolds).toBe(0);
      expect(result.current.canUndo).toBe(false);
      expect(result.current.canRedo).toBe(true);

      act(() => {
        result.current.redo();
      });
      expect(result.current.litUpHoldsMap[100].state).toBe('STARTING');
      expect(result.current.canUndo).toBe(true);
      expect(result.current.canRedo).toBe(false);
    });

    it('undo past the baseline is a no-op', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.undo();
      });
      expect(result.current.litUpHoldsMap).toEqual({});
      expect(result.current.canUndo).toBe(false);

      act(() => {
        result.current.redo();
      });
      expect(result.current.litUpHoldsMap).toEqual({});
      expect(result.current.canRedo).toBe(false);
    });

    it('loadHolds resets history to a fresh baseline', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      expect(result.current.canUndo).toBe(true);

      act(() => {
        result.current.loadHolds({ 200: { state: 'HAND', color: '#00FFFF', displayColor: '#00FFFF' } });
      });

      // Can't undo back to the 100-painted state or the empty canvas before it.
      expect(result.current.canUndo).toBe(false);
      expect(result.current.canRedo).toBe(false);
      expect(result.current.litUpHoldsMap[200].state).toBe('HAND');
    });

    it('clear (resetHolds) is undoable', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.setHoldState(200, 'HAND');
      });

      act(() => {
        result.current.resetHolds();
      });
      expect(result.current.totalHolds).toBe(0);
      expect(result.current.canUndo).toBe(true);

      act(() => {
        result.current.undo();
      });
      expect(result.current.totalHolds).toBe(2);
      expect(result.current.litUpHoldsMap[100].state).toBe('STARTING');
      expect(result.current.litUpHoldsMap[200].state).toBe('HAND');
    });

    it('duplicateFrame and deleteFrame are undoable', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.duplicateFrame();
      });
      expect(result.current.frameCount).toBe(2);

      act(() => {
        result.current.undo();
      });
      expect(result.current.frameCount).toBe(1);
      // Undoing the duplicate clamps the index back into range.
      expect(result.current.currentFrameIndex).toBe(0);

      act(() => {
        result.current.redo();
      });
      expect(result.current.frameCount).toBe(2);
      expect(result.current.currentFrameIndex).toBe(1);
    });

    it('a new edit after undo clears the redo branch', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.undo();
      });
      expect(result.current.canRedo).toBe(true);

      act(() => {
        result.current.setHoldState(200, 'HAND');
      });
      expect(result.current.canRedo).toBe(false);
      expect(result.current.litUpHoldsMap[200].state).toBe('HAND');
    });

    it('redundant and blocked edits do not grow history', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      // Re-paint the same hold to the same state — should not add an undo step.
      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      // Exactly one undo returns to the empty baseline.
      act(() => {
        result.current.undo();
      });
      expect(result.current.totalHolds).toBe(0);
      expect(result.current.canUndo).toBe(false);
    });

    it('a blocked third STARTING records no history step', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      act(() => {
        result.current.setHoldState(100, 'STARTING');
      });
      act(() => {
        result.current.setHoldState(200, 'STARTING');
      });
      // Blocked by the max-2 cap.
      act(() => {
        result.current.setHoldState(300, 'STARTING');
      });

      // Two undos clear both real edits; a third does nothing.
      act(() => {
        result.current.undo();
      });
      act(() => {
        result.current.undo();
      });
      expect(result.current.totalHolds).toBe(0);
      expect(result.current.canUndo).toBe(false);
    });

    it('caps history at the depth limit, dropping the oldest steps', () => {
      const { result } = renderHook(() => useCreateClimb('kilter'));

      // 60 distinct FOOT holds (no max cap on FOOT) — more than HISTORY_LIMIT (50).
      for (let holdId = 1; holdId <= 60; holdId += 1) {
        act(() => {
          result.current.setHoldState(holdId, 'FOOT');
        });
      }
      expect(result.current.totalHolds).toBe(60);

      // Undo as far as possible — capped at 50 steps.
      let undoCount = 0;
      while (result.current.canUndo) {
        act(() => {
          result.current.undo();
        });
        undoCount += 1;
        if (undoCount > 100) {
          break;
        } // safety against an infinite loop on a bug
      }
      expect(undoCount).toBe(50);
      // The 10 oldest holds remain (history fell off the front, not the canvas).
      expect(result.current.totalHolds).toBe(10);
    });

    it('with initial frames, undo cannot cross below the seed', () => {
      const initialFrames = [{ 100: { state: 'STARTING' as const, color: '#00FF00', displayColor: '#00FF00' } }];
      const { result } = renderHook(() => useCreateClimb('kilter', { initialFrames }));

      expect(result.current.canUndo).toBe(false);

      act(() => {
        result.current.setHoldState(200, 'HAND');
      });
      act(() => {
        result.current.undo();
      });

      // Back to the seed, not an empty canvas.
      expect(result.current.litUpHoldsMap[100].state).toBe('STARTING');
      expect(result.current.litUpHoldsMap[200]).toBeUndefined();
      expect(result.current.canUndo).toBe(false);
    });

    it('redo caps past at HISTORY_LIMIT even when past is already full', () => {
      // Normal hook usage cannot place past.length === HISTORY_LIMIT while future
      // is non-empty (APPLY always clears future; UNDO always shrinks past before
      // REDO can run). However, a future action that seeds past (e.g. a
      // LOAD-with-history) could create exactly this state. This test calls the
      // reducer directly with that edge-case state to verify capPast is applied.
      // Without the capPast call in REDO the assertion fails: past grows to
      // HISTORY_LIMIT + 1.
      const foot = (id: number): LitUpHoldsMap => ({
        [id]: { state: 'FOOT', color: '#FFA500', displayColor: '#FFA500' },
      });
      const snapshot = (id: number): FramesSnapshot => ({ present: [foot(id)], currentFrameIndex: 0 });

      const edgeState: FramesHistory = {
        past: Array.from({ length: HISTORY_LIMIT }, (_, i) => snapshot(i + 1)),
        present: [foot(HISTORY_LIMIT + 1)],
        future: [snapshot(HISTORY_LIMIT + 2)],
        currentFrameIndex: 0,
      };

      const next = framesReducer(edgeState, { type: 'REDO' });

      expect(next.past.length).toBeLessThanOrEqual(HISTORY_LIMIT);
      expect(next.present).toEqual([foot(HISTORY_LIMIT + 2)]);
      expect(next.future).toHaveLength(0);
    });
  });
});
