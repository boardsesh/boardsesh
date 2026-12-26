// @vitest-environment jsdom
// The Climb later bookmark in the player before there is a list, and where there
// never is one. The tap and its answer are in `player-climb-later.test.tsx`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { ADD_FAVORITE } from '@boardsesh/graphql/operations';

const { request, announce } = vi.hoisted(() => ({ request: vi.fn(), announce: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../drawer-action-bar/DrawerActionBar', () => ({
  ActionButton: (props: {
    iconName: string;
    active: boolean;
    disabled?: boolean;
    onPress: () => void;
    testID: string;
  }) => (
    <button
      type="button"
      data-testid={props.testID}
      aria-pressed={props.active}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      <i data-icon={props.iconName} />
    </button>
  ),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: { primary: '#6D28D9' } }) }));
vi.mock('../../../hooks/use-climb-later-loss', () => ({ useClimbLaterLoss: () => vi.fn() }));
vi.mock('../../../hooks/use-climb-later-loss-words', () => ({
  resolveClimbLaterLoss: vi.fn(),
  useClimbLaterLossWords: () => vi.fn(),
}));
vi.mock('../use-is-player-in-sight', () => ({ useIsPlayerInSight: () => () => true }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../hooks/favorite-offline-writes', () => ({}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: announce }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn(), hapticError: vi.fn() }));
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));

import { startClimbLaterSession } from '../../../lib/climb-later/climb-later-session';
import { PlayerClimbLaterButton } from '../PlayerClimbLaterButton';
import { usePlayerClimbLater } from '../use-player-climb-later';

const BOARD = { boardName: 'kilter', angle: 40 };
const CRIMP = { uuid: 'crimp', name: 'Crimp Line', boardType: 'kilter', mirrored: false };

let playerRenders = 0;
function Player() {
  playerRenders += 1;
  const { climbLater } = usePlayerClimbLater({
    climb: CRIMP,
    boardConfig: BOARD,
    isMirrored: false,
    isPane: false,
  });
  return <PlayerClimbLaterButton size="sm" climbLater={climbLater} />;
}

const settle = () => act(async () => vi.advanceTimersByTimeAsync(0));
const bookmark = () => screen.getByTestId('player-climb-later');
const tap = () => fireEvent.click(bookmark());

let end: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  request.mockResolvedValue({});
  playerRenders = 0;
  end = startClimbLaterSession({ userId: 'viewer', queryClient: new QueryClient(), offlineEnabled: () => false });
});
afterEach(() => {
  cleanup();
  end();
  climbLaterStore.reset();
  vi.useRealTimers();
});

describe('before the list has loaded', () => {
  beforeEach(() => climbLaterStore.reset());

  it('is there from the first frame, and the player does not render again when it loads', () => {
    render(<Player />);
    expect(bookmark().getAttribute('aria-pressed')).toBe('false');
    const before = playerRenders;
    const save = { boardType: 'kilter', climbUuid: 'crimp', angle: 40, isMirror: false, savedAt: '2026-01-01' };
    act(() => climbLaterStore.replaceAll([save], climbLaterStore.getWriteStamp()));
    expect(bookmark().getAttribute('aria-pressed')).toBe('true');
    expect(playerRenders).toBe(before);
  });

  it('saves with a tap, shows it at once, and keeps it when the list arrives without it', async () => {
    render(<Player />);
    const readBefore = climbLaterStore.getWriteStamp();
    tap();
    expect(bookmark().getAttribute('aria-pressed')).toBe('true');
    expect(bookmark().querySelector('i')?.dataset.icon).toBe('saved.fill');
    expect(announce).toHaveBeenCalledExactlyOnceWith('climbLater.savedTo');
    await settle();
    expect(request).toHaveBeenCalledExactlyOnceWith(ADD_FAVORITE, {
      input: { boardName: 'kilter', climbUuid: 'crimp', angle: 40 },
    });
    act(() => climbLaterStore.replaceAll([], readBefore));
    expect(bookmark().getAttribute('aria-pressed')).toBe('true');
  });
});

describe('on a server without Climb later', () => {
  it('stays where it was, greyed out, and a tap does nothing', () => {
    render(<Player />);
    const before = playerRenders;
    act(() => climbLaterStore.markUnsupported());
    expect(bookmark()).toHaveProperty('disabled', true);
    tap();
    expect(bookmark().getAttribute('aria-pressed')).toBe('false');
    expect(announce).not.toHaveBeenCalled();
    expect(playerRenders).toBe(before);
  });
});
