// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';

const store = vi.hoisted(() => ({ value: undefined as unknown, writes: 0 }));

vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({}) }));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
  Dimensions: { get: () => ({ width: 320, height: 600 }) },
}));
vi.mock('../../preference-store', () => ({
  getPreference: vi.fn(async () => store.value),
  setPreference: vi.fn(async (_key: string, value: unknown) => {
    store.value = JSON.parse(JSON.stringify(value));
    store.writes += 1;
  }),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({ useOfflineDownloadsEnabled: () => true }));
vi.mock('../../../offline/use-downloaded-scope-keys', () => ({ useDownloadedScopeKeys: () => ({ data: [] }) }));
vi.mock('../../../settings', () => ({
  useSetting: (key: string) => [key === 'syncEnabledBoards' ? [] : false, () => {}],
  offlineBoardKeyForBoard: (board: { uuid: string }) => `scope:${board.uuid}`,
}));
vi.mock('../../../components/board-discovery/board-offline-state', () => ({ boardDownloadState: () => 'off' }));
vi.mock('../nudge-analytics', () => ({
  trackNudgeShown: vi.fn(),
  trackNudgeAccepted: vi.fn(),
  trackNudgeDismissed: vi.fn(),
}));

import { useOfflineNudge } from '../use-offline-nudge';
import { __resetNudgeStateCacheForTests, loadNudgeState, updateNudgeState } from '../nudge-storage';
import { withNudgeDismissed, type OfflineNudgeState } from '../nudge-policy';

const board = { uuid: 'board-1', boardType: 'kilter', layoutId: 1, name: 'Home' } as unknown as UserBoard;

beforeEach(() => {
  store.value = undefined;
  store.writes = 0;
  __resetNudgeStateCacheForTests();
});
afterEach(() => cleanup());

describe('useOfflineNudge writes', () => {
  // A spotlight or the player's similar-climbs section can stay mounted for a
  // whole session. Its impression must build on what is stored now, not on the
  // copy it loaded at mount, or it wipes the Strava offer's "Don't ask again".
  it('keeps a Strava dismiss-forever written after the host mounted', async () => {
    const { result, rerender } = renderHook(
      ({ current }: { current: UserBoard | null }) => useOfflineNudge({ surface: 'board_card', board: current }),
      { initialProps: { current: null as UserBoard | null } },
    );
    await waitFor(async () => expect(await loadNudgeState()).not.toBeNull());

    await updateNudgeState((state) => withNudgeDismissed(state, 'strava_post_session', 'forever', Date.now()));
    const writesBefore = store.writes;

    rerender({ current: board });
    result.current.expose();
    await waitFor(() => expect(store.writes).toBeGreaterThan(writesBefore));

    const stored = store.value as OfflineNudgeState;
    expect(stored.surfaces.board_card.shownCount).toBe(1);
    expect(stored.surfaces.strava_post_session.dismissedForever).toBe(true);
  });

  it('keeps the cross-prompt cooldown when an older host records a dismissal', async () => {
    const { result, rerender } = renderHook(
      ({ current }: { current: UserBoard | null }) => useOfflineNudge({ surface: 'board_card', board: current }),
      { initialProps: { current: board as UserBoard | null } },
    );
    await waitFor(() => expect(result.current.visible).toBe(true));
    result.current.expose();
    await waitFor(() => expect(store.writes).toBe(1));

    await updateNudgeState((state) => ({ ...state, lastPromptAtMs: 123 }));
    result.current.dismiss('once');
    rerender({ current: board });
    await waitFor(() => expect(store.writes).toBe(3));

    const stored = store.value as OfflineNudgeState;
    expect(stored.lastPromptAtMs).toBe(123);
    expect(stored.surfaces.board_card.shownCount).toBe(1);
  });
});
