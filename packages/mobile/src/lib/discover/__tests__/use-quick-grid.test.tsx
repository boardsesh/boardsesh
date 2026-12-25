// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { quickGridTileKey, type QuickGridPlaylist, type QuickGridSmartList } from '../discover-hub-model';
import { useQuickGrid } from '../use-quick-grid';

const SAVE: ClimbLaterSave = {
  boardType: 'kilter',
  climbUuid: 'climb-1',
  angle: 40,
  isMirror: false,
  savedAt: '2026-12-01T10:00:00.000Z',
};
const holdSaves = (saves: ClimbLaterSave[]) =>
  act(() => climbLaterStore.replaceAll(saves, climbLaterStore.getWriteStamp()));

const grid = (enabled: boolean, smartCounts?: QuickGridSmartList[]) =>
  renderHook(() => useQuickGrid<QuickGridPlaylist>({ enabled, saved: [], own: [], smartCounts, myDraftCount: 2 }))
    .result;

afterEach(() => act(() => climbLaterStore.reset()));

describe('useQuickGrid', () => {
  it('shows the Climb later tile from the phone, before the server has counted anything', () => {
    const result = grid(true);
    expect(result.current.gridTiles).toEqual([]);
    holdSaves([SAVE]);
    expect(result.current.gridTiles).toEqual([{ kind: 'smart', smart: { type: 'CLIMB_LATER', count: 1 } }]);
    holdSaves([]);
    expect(result.current.gridTiles).toEqual([]);
  });

  it('starts the empty lists with Climb later, once it is known to be empty', () => {
    const keys = (result: ReturnType<typeof grid>) => result.current.gridTiles.map(quickGridTileKey);
    // Loading, signed out, or a server without it.
    expect(keys(grid(true, []))).not.toContain('smart:CLIMB_LATER');
    holdSaves([]);
    expect(keys(grid(true, []))).toEqual([
      'smart:CLIMB_LATER',
      'smart:LIKED_CLIMBS',
      'smart:FIVE_STARS',
      'smart:CREATED_CLIMBS',
    ]);
  });

  it('shows no tile while the grid is off', () => {
    const result = grid(false);
    holdSaves([SAVE]);
    expect(result.current.gridTiles).toEqual([]);
  });

  it('counts drafts with the climbs a climber set', () => {
    const result = grid(true, [{ type: 'CREATED_CLIMBS', count: 3 }]);
    expect(result.current.smartCountsByType.get('CREATED_CLIMBS')).toBe(5);
    expect(result.current.gridTiles.map(quickGridTileKey)).toContain('smart:CREATED_CLIMBS');
  });
});
