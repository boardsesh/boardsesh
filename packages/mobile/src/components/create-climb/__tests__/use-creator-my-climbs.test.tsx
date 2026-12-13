// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ctrl = vi.hoisted(() => ({
  storage: {} as Record<string, string>,
  queryArgs: [] as Array<{ userId: string | undefined; enabled: boolean }>,
  refetch: vi.fn(async () => undefined),
  pages: undefined as undefined | Array<{ climbs: Array<{ uuid: string }>; totalCount: number }>,
  offline: { isOffline: false, isBlocked: false, reason: null as null | 'offline' },
  focus: null as null | (() => void),
}));

// The editor coming back into focus: the first focus runs as it mounts, a
// later one when the test calls `ctrl.focus`.
vi.mock('expo-router', async () => {
  const React = await import('react');
  return {
    useFocusEffect: (effect: () => void) => {
      ctrl.focus = effect;
      React.useEffect(() => {
        effect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
    },
  };
});

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => ctrl.storage[key] ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      ctrl.storage[key] = value;
    }),
    removeItem: vi.fn(async (key: string) => {
      delete ctrl.storage[key];
    }),
  },
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useMyDraftClimbs: (userId: string | undefined, enabled: boolean) => {
    ctrl.queryArgs.push({ userId, enabled });
    return {
      data: ctrl.pages ? { pages: ctrl.pages } : undefined,
      status: ctrl.pages ? 'success' : 'pending',
      fetchStatus: 'idle',
      refetch: ctrl.refetch,
    };
  },
}));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? 'user-1' : undefined, isLoading: false }),
}));
vi.mock('../../../hooks/use-offline-query-state', () => ({ useOfflineQueryState: () => ctrl.offline }));

import { CREATE_MY_CLIMBS_SECTION_KEY, useCreatorMyClimbs } from '../use-creator-my-climbs';
import { STORAGE_KEY, resetSectionExpandStoreForTests } from '../../../lib/section-expand-store';

const refreshPhoneDrafts = vi.fn();

function renderShelf(overrides: Partial<Parameters<typeof useCreatorMyClimbs>[0]> = {}) {
  return renderHook(() =>
    useCreatorMyClimbs({
      signedIn: true,
      phoneDrafts: [],
      refreshPhoneDrafts,
      currentClimbUuids: [],
      currentSlotKey: null,
      ...overrides,
    }),
  );
}

beforeEach(() => {
  ctrl.storage = {};
  ctrl.queryArgs = [];
  ctrl.pages = undefined;
  ctrl.offline = { isOffline: false, isBlocked: false, reason: null };
  ctrl.refetch.mockClear();
  ctrl.focus = null;
  refreshPhoneDrafts.mockClear();
  resetSectionExpandStoreForTests();
});
afterEach(() => vi.clearAllMocks());

describe('useCreatorMyClimbs', () => {
  it('hides the row and asks for nothing when signed out', () => {
    const { result } = renderShelf({ signedIn: false });
    expect(result.current.visible).toBe(false);
    expect(ctrl.queryArgs.at(-1)).toEqual({ userId: undefined, enabled: false });
  });

  it("reads the climber's own drafts from every board and counts them all", () => {
    ctrl.pages = [{ climbs: [{ uuid: 'a' }, { uuid: 'b' }], totalCount: 7 }];
    const { result } = renderShelf();
    expect(ctrl.queryArgs.at(-1)).toEqual({ userId: 'user-1', enabled: true });
    expect(result.current.visible).toBe(true);
    expect(result.current.draftCount).toBe(7);
    expect(result.current.entries.map((entry) => entry.key)).toEqual(['account:a', 'account:b']);
  });

  it('leaves the draft open in the editor off the shelf', () => {
    ctrl.pages = [{ climbs: [{ uuid: 'a' }, { uuid: 'b' }], totalCount: 2 }];
    const { result } = renderShelf({ currentClimbUuids: ['a', undefined] });
    expect(result.current.entries.map((entry) => entry.key)).toEqual(['account:b']);
    expect(result.current.draftCount).toBe(1);
  });

  it('starts closed, and remembers an open across editors', async () => {
    const first = renderShelf();
    expect(first.result.current.expanded).toBe(false);

    act(() => first.result.current.toggle());
    expect(first.result.current.expanded).toBe(true);
    await waitFor(() =>
      expect(JSON.parse(ctrl.storage[STORAGE_KEY] ?? '{}')).toEqual({ [CREATE_MY_CLIMBS_SECTION_KEY]: true }),
    );
    first.unmount();

    // The next editor opens with the shelf the way it was left.
    const second = renderShelf();
    expect(second.result.current.expanded).toBe(true);
    act(() => second.result.current.toggle());
    expect(second.result.current.expanded).toBe(false);
    await waitFor(() =>
      expect(JSON.parse(ctrl.storage[STORAGE_KEY] ?? '{}')).toEqual({ [CREATE_MY_CLIMBS_SECTION_KEY]: false }),
    );
  });

  it('catches up on open, never on close', () => {
    const { result } = renderShelf();
    act(() => result.current.toggle());
    expect(ctrl.refetch).toHaveBeenCalledTimes(1);
    expect(refreshPhoneDrafts).toHaveBeenCalledTimes(1);
    act(() => result.current.toggle());
    expect(ctrl.refetch).toHaveBeenCalledTimes(1);
  });

  it('does not ask the server again on open while offline, and says why when nothing is cached', () => {
    ctrl.offline = { isOffline: true, isBlocked: true, reason: 'offline' };
    const { result } = renderShelf();
    act(() => result.current.toggle());
    expect(ctrl.refetch).not.toHaveBeenCalled();
    expect(result.current.body).toEqual({ kind: 'blocked', reason: 'offline' });
  });

  it('catches up when the editor comes back into focus, not on its first focus', () => {
    renderShelf();
    expect(ctrl.refetch).not.toHaveBeenCalled();
    expect(refreshPhoneDrafts).not.toHaveBeenCalled();

    act(() => ctrl.focus?.());
    expect(ctrl.refetch).toHaveBeenCalledTimes(1);
    expect(refreshPhoneDrafts).toHaveBeenCalledTimes(1);
  });

  it("re-reads this phone's copies on focus while offline, without asking the server", () => {
    ctrl.offline = { isOffline: true, isBlocked: true, reason: 'offline' };
    renderShelf();
    act(() => ctrl.focus?.());
    expect(ctrl.refetch).not.toHaveBeenCalled();
    expect(refreshPhoneDrafts).toHaveBeenCalledTimes(1);
  });

  it('hands an unchanged draft the same row object, so its memoised row skips a render', () => {
    ctrl.pages = [{ climbs: [{ uuid: 'a' }, { uuid: 'b' }], totalCount: 2 }];
    const phone = (updatedAtMs: number) => ({
      boardKey: 'kilter:1:10:1:40',
      board: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1', angle: 40 },
      draft: { holdsJson: '{}', name: '', description: '', isDraft: true, updatedAtMs },
    });
    const { result, rerender } = renderHook(
      ({ phoneDrafts }) =>
        useCreatorMyClimbs({
          signedIn: true,
          phoneDrafts,
          refreshPhoneDrafts,
          currentClimbUuids: [],
          currentSlotKey: null,
        }),
      { initialProps: { phoneDrafts: [phone(1)] } },
    );
    const [firstPhone, firstAccount] = result.current.entries;

    // The phone's slots are re-read: same draft, new objects.
    rerender({ phoneDrafts: [phone(1)] });
    expect(result.current.entries[0]).toBe(firstPhone);
    expect(result.current.entries[1]).toBe(firstAccount);

    // An edit to the phone copy is a new row; the account's rows hold.
    rerender({ phoneDrafts: [phone(2)] });
    expect(result.current.entries[0]).not.toBe(firstPhone);
    expect(result.current.entries[1]).toBe(firstAccount);
  });
});
