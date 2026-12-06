// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockStorage = new Map<string, string>();
const analytics = vi.hoisted(() => ({ track: vi.fn() }));

vi.mock('react-native-mmkv', () => ({
  createMMKV: vi.fn(() => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => {
      mockStorage.set(key, value);
    },
    remove: (key: string) => {
      mockStorage.delete(key);
    },
    clearAll: () => mockStorage.clear(),
  })),
}));
vi.mock('../../analytics', () => ({ track: analytics.track }));

import { getSetting, resetAllSettings } from '../../../settings';
import {
  MAX_REMEMBERED_DISCOVER_SCOPES,
  availableDiscoverWidths,
  discoverLayoutLabel,
  offScopeBoardLabel,
  readDiscoverScopeWidth,
  resolveDiscoverScope,
  useDiscoverScope,
  writeDiscoverScopeWidth,
  type DiscoverScopeBoard,
} from '../discover-scope';

const KILTER_ORIGINAL: DiscoverScopeBoard = { boardType: 'kilter', layoutId: 1, name: 'Home wall' };
const KILTER_HOMEWALL: DiscoverScopeBoard = { boardType: 'kilter', layoutId: 8 };
const TENSION_MIRROR: DiscoverScopeBoard = { boardType: 'tension', layoutId: 10 };

beforeEach(() => {
  mockStorage.clear();
  resetAllSettings();
  analytics.track.mockClear();
});

describe('discover scope memory', () => {
  it('opens every board on its own layout', () => {
    expect(readDiscoverScopeWidth('kilter:1')).toBe('layout');
  });

  it('remembers a widened scope per board', () => {
    writeDiscoverScopeWidth('kilter:1', 'all');
    writeDiscoverScopeWidth('tension:10', 'brand');
    expect(readDiscoverScopeWidth('kilter:1')).toBe('all');
    expect(readDiscoverScopeWidth('tension:10')).toBe('brand');
    expect(readDiscoverScopeWidth('kilter:8')).toBe('layout');
  });

  it('takes no room for a board back on its layout', () => {
    writeDiscoverScopeWidth('kilter:1', 'brand');
    writeDiscoverScopeWidth('kilter:1', 'layout');
    expect(getSetting('discoverScopesV1')).toBeNull();
  });

  it('drops the oldest board past the cap', () => {
    for (let layoutId = 0; layoutId <= MAX_REMEMBERED_DISCOVER_SCOPES; layoutId += 1) {
      writeDiscoverScopeWidth(`kilter:${layoutId}`, 'all');
    }
    expect(readDiscoverScopeWidth('kilter:0')).toBe('layout');
    expect(readDiscoverScopeWidth(`kilter:${MAX_REMEMBERED_DISCOVER_SCOPES}`)).toBe('all');
  });

  it('reads a malformed record as the default', () => {
    mockStorage.set('discoverScopesV1', JSON.stringify({ entries: [{ boardKey: 'kilter:1', width: 'everything' }] }));
    expect(readDiscoverScopeWidth('kilter:1')).toBe('layout');
  });
});

describe('resolveDiscoverScope', () => {
  it('filters on the layout, the board type, or nothing', () => {
    expect(resolveDiscoverScope(KILTER_ORIGINAL, 'layout')).toEqual({
      width: 'layout',
      boardType: 'kilter',
      layoutId: 1,
    });
    expect(resolveDiscoverScope(KILTER_ORIGINAL, 'brand')).toEqual({ width: 'brand', boardType: 'kilter' });
    expect(resolveDiscoverScope(KILTER_ORIGINAL, 'all')).toEqual({ width: 'all' });
  });

  it('is every board without an active board', () => {
    expect(resolveDiscoverScope(null, 'layout')).toEqual({ width: 'all' });
    expect(availableDiscoverWidths(null)).toEqual(['all']);
  });

  it('offers a spray wall no brand width', () => {
    const wall = { boardType: 'spray', layoutId: 4242 };
    expect(availableDiscoverWidths(wall)).toEqual(['layout', 'all']);
    expect(resolveDiscoverScope(wall, 'brand')).toEqual({ width: 'all' });
  });
});

describe('useDiscoverScope', () => {
  it('restores each board its own width and reports a change', () => {
    const { result, rerender } = renderHook(({ board }: { board: DiscoverScopeBoard }) => useDiscoverScope(board), {
      initialProps: { board: KILTER_ORIGINAL },
    });
    expect(result.current.scope.width).toBe('layout');

    act(() => result.current.setWidth('all'));
    expect(result.current.scope).toEqual({ width: 'all' });
    expect(analytics.track).toHaveBeenCalledWith('Discover Scope Changed', {
      from: 'layout',
      to: 'all',
      boardType: 'kilter',
    });

    rerender({ board: TENSION_MIRROR });
    expect(result.current.scope.width).toBe('layout');

    rerender({ board: KILTER_ORIGINAL });
    expect(result.current.scope.width).toBe('all');
  });

  it('reports nothing for the width already in force', () => {
    const { result } = renderHook(() => useDiscoverScope(KILTER_ORIGINAL));
    act(() => result.current.setWidth('layout'));
    expect(analytics.track).not.toHaveBeenCalled();
  });
});

describe('board labels', () => {
  it('names layouts the way climbers do', () => {
    expect(discoverLayoutLabel('kilter', 1)).toBe('Kilter Original');
    expect(discoverLayoutLabel('tension', 10)).toBe('Tension 2 Mirror');
    expect(discoverLayoutLabel('moonboard', 3)).toBe('MoonBoard 2024');
  });

  it("names a spray wall by its own name only for its owner's capsule", () => {
    expect(discoverLayoutLabel('spray', 77, 'Garage wall')).toBe('Garage wall');
    expect(offScopeBoardLabel({ boardType: 'spray', layoutId: 77 }, KILTER_ORIGINAL)).toBe('Spray wall');
  });

  it('draws no board line for a playlist on the scope board', () => {
    expect(offScopeBoardLabel({ boardType: 'kilter', layoutId: 1 }, KILTER_ORIGINAL)).toBeNull();
    // A synced circuit with no layout of its own, placed by its climbs.
    expect(offScopeBoardLabel({ boardType: 'kilter', layoutId: null, primaryLayoutId: 1 }, KILTER_ORIGINAL)).toBeNull();
  });

  it('names the other board for a playlist elsewhere', () => {
    expect(offScopeBoardLabel({ boardType: 'kilter', layoutId: 8 }, KILTER_ORIGINAL)).toBe('Kilter Homewall');
    expect(offScopeBoardLabel({ boardType: 'tension', layoutId: 10 }, KILTER_ORIGINAL)).toBe('Tension 2 Mirror');
    expect(offScopeBoardLabel({ boardType: 'tension', layoutId: null }, KILTER_HOMEWALL)).toBe('Tension');
    expect(offScopeBoardLabel({ boardType: 'kilter', layoutId: null }, KILTER_HOMEWALL)).toBeNull();
  });
});
