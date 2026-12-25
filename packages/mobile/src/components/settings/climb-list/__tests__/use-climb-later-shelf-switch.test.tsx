// @vitest-environment jsdom
//
// The only way back for a shelf hidden for good, over the real phone record.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAuthenticated: true,
  userId: 'ana' as string | null,
  track: vi.fn(),
}));

vi.mock('react-native-mmkv', () => ({ createMMKV: vi.fn() }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../../lib/settings-analytics', () => ({ trackSettingChanged: mocks.track }));
vi.mock('../../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: mocks.isAuthenticated }),
}));
vi.mock('../../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => mocks.userId }));

const { readClimbLaterShelf, resetClimbLaterShelfForTests, setClimbLaterShelfHidden } =
  await import('../../../../lib/climb-later/climb-later-shelf-state');
const { useClimbLaterShelfSwitch } = await import('../use-climb-later-shelf-switch');

describe('useClimbLaterShelfSwitch', () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    resetClimbLaterShelfForTests({
      getString: (key) => values.get(key),
      set: (key, value) => void (typeof value === 'string' && values.set(key, value)),
    });
  });

  afterEach(() => {
    cleanup();
    mocks.track.mockReset();
    Object.assign(mocks, { isAuthenticated: true, userId: 'ana' });
  });

  it('is on until the shelf is hidden, and brings a hidden one back', () => {
    const { result } = renderHook(() => useClimbLaterShelfSwitch());
    expect(result.current?.enabled).toBe(true);

    act(() => setClimbLaterShelfHidden('ana', true));
    expect(result.current?.enabled).toBe(false);

    act(() => result.current?.onChange(true));
    expect(result.current?.enabled).toBe(true);
    expect(readClimbLaterShelf('ana').hidden).toBe(false);
    expect(mocks.track).toHaveBeenLastCalledWith('climbList', 'climbLaterShelf', true);

    act(() => result.current?.onChange(false));
    expect(readClimbLaterShelf('ana').hidden).toBe(true);
    expect(mocks.track).toHaveBeenLastCalledWith('climbList', 'climbLaterShelf', false);
  });

  it('is each account its own', () => {
    const { result, rerender } = renderHook(() => useClimbLaterShelfSwitch());
    act(() => result.current?.onChange(false));
    mocks.userId = 'ben';
    rerender();
    expect(result.current?.enabled).toBe(true);
    act(() => result.current?.onChange(false));
    act(() => result.current?.onChange(true));
    expect(readClimbLaterShelf('ana').hidden).toBe(true);
    expect(readClimbLaterShelf('ben').hidden).toBe(false);
    mocks.userId = 'ana';
    rerender();
    expect(result.current?.enabled).toBe(false);
  });

  it('is not offered signed out, also while the last account is still known, or before the account is', () => {
    mocks.isAuthenticated = false;
    const { result, rerender } = renderHook(() => useClimbLaterShelfSwitch());
    expect(result.current).toBeNull();
    Object.assign(mocks, { isAuthenticated: true, userId: null });
    rerender();
    expect(result.current).toBeNull();
  });
});
