// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { Climb } from '@boardsesh/queue';
import type { BoardConfig } from '../../../providers/drawer-host-provider';
import type { MiniPlayerButtonId } from '../../../lib/mini-player-buttons';

const host = vi.hoisted(() => ({
  openQueueSheet: vi.fn(),
  openAnglePicker: vi.fn(),
}));
const favorite = vi.hoisted(() => ({
  serverFavorited: undefined as boolean | undefined,
  statusArgs: [] as unknown[],
  mutate: vi.fn(),
  quantumEnabled: false,
  isRetired: vi.fn<() => Promise<boolean>>(),
}));
const share = vi.hoisted(() => ({ handleShare: vi.fn(), args: null as unknown }));
const navigation = vi.hoisted(() => ({
  canPrevious: true,
  canNext: false,
  onPrevious: vi.fn(),
  onNext: vi.fn(),
  playerOpen: false,
  currentClimbHome: 'floatingBar' as 'floatingBar' | 'detailPane' | 'nativeAccessory',
  previousWalk: null as { kind: 'list'; name: string } | { kind: 'upNext' } | null,
  nextWalk: null as { kind: 'list'; name: string } | { kind: 'upNext' } | null,
}));
const effects = vi.hoisted(() => ({ track: vi.fn(), hapticSelection: vi.fn(), showToast: vi.fn() }));
const queue = vi.hoisted(() => ({
  sessionId: null as string | null,
  currentClimbQueueItem: null as { uuid: string; climb: { uuid: string; mirrored?: boolean | null } } | null,
  mirrorCurrentClimb: vi.fn(async () => true),
}));

vi.mock('react-native', () => ({
  StyleSheet: { create: <Styles,>(styles: Styles) => styles },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: {
        angle?: number;
        name?: string;
      },
    ) => {
      const said = options?.angle ?? options?.name;
      return said == null ? key : `${key}:${said}`;
    },
  }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityState,
  }: {
    children?: ReactNode;
    onPress: () => void;
    disabled?: boolean;
    accessibilityLabel: string;
    accessibilityState?: { selected?: boolean };
  }) =>
    createElement(
      'button',
      {
        'aria-label': accessibilityLabel,
        'aria-pressed': accessibilityState?.selected,
        disabled,
        onClick: onPress,
      },
      children,
    ),
}));
vi.mock('../../Icon', () => ({
  Icon: ({ name, color, size }: { name: string; color?: string; size?: number }) =>
    createElement('i', { 'data-icon': name, 'data-icon-color': color ?? '', 'data-icon-size': size }),
}));
vi.mock('../../play-drawer/AnglePill', () => ({
  AnglePill: ({
    angle,
    onPress,
    accessibilityLabel,
  }: {
    angle: number;
    onPress: () => void;
    accessibilityLabel: string;
  }) => createElement('button', { 'aria-label': accessibilityLabel, onClick: onPress }, `${angle}°`),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { label: '#000', secondaryLabel: '#888' },
    actionColors: { favoriteSelected: '#E11D48' },
    brandColors: { primary: '#6D28D9' },
  }),
}));
vi.mock('../../../theme/tokens', () => ({ opacity: { disabled: 0.4 } }));
const mirrorBadge = vi.hoisted(() => ({
  enabled: true,
  status: null as 'flash' | 'send' | 'attempt' | null,
  targets: [] as unknown[],
}));
vi.mock('../../../hooks/use-mirror-badge-status', () => ({
  useMirrorBadgeStatus: (target: unknown) => {
    mirrorBadge.targets.push(target);
    return target ? mirrorBadge.status : null;
  },
}));
vi.mock('../../../lib/player-buttons-preference', () => ({ usePlayerMirrorBadge: () => mirrorBadge.enabled }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => key === 'quantum-board' && favorite.quantumEnabled,
}));
vi.mock('../../../db/queries/withdrawn-climb', () => ({ isClimbWithdrawn: favorite.isRetired }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: effects.showToast }) }));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueSessionId: () => ({ sessionId: queue.sessionId }),
  useActiveClimbUuid: () => queue.currentClimbQueueItem?.climb.uuid ?? null,
  useQueueActions: () => ({
    mirrorCurrentClimb: queue.mirrorCurrentClimb,
    getQueueSnapshot: () => ({
      sessionId: queue.sessionId,
      queue: [],
      currentClimbQueueItem: queue.currentClimbQueueItem,
    }),
  }),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({
    openQueueSheet: host.openQueueSheet,
    openAnglePicker: host.openAnglePicker,
    boardConfig: { boardName: 'kilter' },
  }),
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useFavoriteStatus: (...args: unknown[]) => {
    favorite.statusArgs = args;
    return { data: favorite.serverFavorited };
  },
  useToggleFavorite: () => ({ mutate: favorite.mutate }),
}));
vi.mock('../../../hooks/use-share-climb-action', () => ({
  useShareClimbAction: (args: unknown) => {
    share.args = args;
    return share.handleShare;
  },
}));
// Has a file of its own: mini-player-climb-later.test.tsx.
vi.mock('../MiniPlayerClimbLaterButton', () => ({ MiniPlayerClimbLaterButton: () => null }));
vi.mock('../../../lib/analytics', () => ({ track: effects.track }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: effects.hapticSelection }));
vi.mock('expo-router', () => ({ useSegments: () => [] }));
vi.mock('../../../hooks/use-current-climb-surface', () => ({
  useCurrentClimbSurface: () => ({ home: navigation.currentClimbHome }),
}));
vi.mock('../../../lib/route-segments', () => ({ isPlayerRoute: () => navigation.playerOpen }));
vi.mock('../use-mini-player-navigation', () => ({
  useMiniPlayerNavigation: () => navigation,
  MiniPlayerTrackPager: () => createElement('span', { 'data-track-pager': true }),
}));

import { useMiniPlayerFavorite, MiniPlayerLeadingButtons } from '../MiniPlayerButtons';
import { getLastPick, resetLastPickForTests, setLastPick } from '../../../lib/last-pick-store';

const climb = {
  uuid: 'climb-a',
  name: 'Climb A',
  frames: 'p1r12',
  setter_username: 'setter',
  angle: 40,
  ascensionist_count: 3,
  difficulty: 'V4',
  quality_average: '3',
  stars: 3,
  difficulty_error: '0',
  benchmark_difficulty: null,
} as Climb;
const board: BoardConfig = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };

type RenderOptions = {
  climbBoard?: BoardConfig | null;
  angle?: number | null;
  /** `null`: a climb drawn on another board. */
  angleClimbUuid?: string | null;
  /** The climb the bar shows. */
  shownClimb?: Climb;
  wideLayout?: boolean;
};

function renderButtons(
  buttonIds: readonly MiniPlayerButtonId[],
  {
    climbBoard = board,
    angle = 40,
    angleClimbUuid = 'climb-a',
    shownClimb = climb,
    wideLayout = false,
  }: RenderOptions = {},
) {
  return render(
    createElement(MiniPlayerLeadingButtons, {
      buttonIds,
      climb: shownClimb,
      queueItemUuid: 'item-a',
      climbBoard,
      angle,
      angleClimbUuid: angleClimbUuid ?? undefined,
      bluetoothConnected: true,
      slotWidth: 44,
      rowHeight: 52,
      wideLayout,
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  favorite.serverFavorited = undefined;
  favorite.quantumEnabled = false;
  favorite.isRetired.mockResolvedValue(false);
  navigation.canPrevious = true;
  navigation.canNext = false;
  navigation.playerOpen = false;
  navigation.currentClimbHome = 'floatingBar';
  navigation.previousWalk = null;
  navigation.nextWalk = null;
  queue.sessionId = null;
  queue.currentClimbQueueItem = { uuid: 'item-a', climb };
});

describe('MiniPlayerLeadingButtons', () => {
  it('draws one slot per button, in the order it was given', () => {
    const { container } = renderButtons(['favorite', 'queue', 'previous', 'next']);
    const slots = Array.from(container.querySelectorAll('[data-testid^="mini-player-slot-"]')).map((slot) =>
      slot.getAttribute('data-testid'),
    );
    expect(slots).toEqual([
      'mini-player-slot-favorite',
      'mini-player-slot-queue',
      'mini-player-slot-previous',
      'mini-player-slot-next',
    ]);
  });

  it('draws ⏮ ⏭ first on a wide bar, as the resolver orders them', () => {
    const { container } = renderButtons(['previous', 'next', 'favorite'], { wideLayout: true });
    const slots = Array.from(container.querySelectorAll('[data-testid^="mini-player-slot-"]')).map((slot) =>
      slot.getAttribute('data-testid'),
    );
    expect(slots).toEqual(['mini-player-slot-previous', 'mini-player-slot-next', 'mini-player-slot-favorite']);
  });

  it("draws Music's iPad glyphs on a wide bar: ⏮ ⏭ filled at 24pt, the others 19pt and secondary", () => {
    favorite.serverFavorited = false;
    const icons = (wideLayout: boolean) =>
      Array.from(
        renderButtons(['previous', 'next', 'favorite'], { wideLayout }).container.querySelectorAll('[data-icon]'),
      ).map((icon) => [
        icon.getAttribute('data-icon'),
        icon.getAttribute('data-icon-size'),
        icon.getAttribute('data-icon-color'),
      ]);
    expect(icons(true)).toEqual([
      ['skip.previous.fill', '24', '#000'],
      ['skip.next.fill', '24', '#000'],
      ['favorite', '19', '#888'],
    ]);
    // An iPhone keeps the glyphs it always had.
    expect(icons(false)).toEqual([
      ['favorite', '22', '#000'],
      ['skip.previous', '22', '#000'],
      ['skip.next', '22', '#000'],
    ]);
  });

  describe('Favorite', () => {
    const quantumBoard: BoardConfig = { boardName: 'quantum', layoutId: 9104, sizeId: 9204, setIds: '1', angle: 0 };
    const quantumClimb = { ...climb, boardType: 'quantum' as const, layoutId: 9104, angle: 0, frames: '' };

    it('checks a Quantum heart against the local catalogue at tap time', async () => {
      favorite.quantumEnabled = true;
      favorite.isRetired.mockResolvedValueOnce(true);
      const { getByLabelText } = renderButtons(['favorite'], { climbBoard: quantumBoard, shownClimb: quantumClimb });
      const heart = getByLabelText('playView.actionBar.addFavoriteAria');
      await act(async () => fireEvent.click(heart));
      expect(favorite.mutate).not.toHaveBeenCalled();
      fireEvent.click(heart);
      await waitFor(() =>
        expect(favorite.mutate).toHaveBeenCalledWith(
          expect.objectContaining({ input: { boardName: 'quantum', climbUuid: climb.uuid, angle: 0 } }),
          expect.any(Object),
        ),
      );
    });

    it('discards a Quantum heart tap when the flag turns off during the local read', async () => {
      favorite.quantumEnabled = true;
      let completeRead: (retired: boolean) => void = () => {};
      favorite.isRetired.mockReturnValueOnce(
        new Promise((resolve) => {
          completeRead = resolve;
        }),
      );
      const { result, rerender } = renderHook(() =>
        useMiniPlayerFavorite({
          climb: quantumClimb,
          climbBoard: quantumBoard,
          source: 'mini_player',
          bluetoothConnected: false,
        }),
      );
      const staleToggle = result.current.toggle;
      act(staleToggle);
      expect(favorite.isRetired).toHaveBeenCalledOnce();
      favorite.quantumEnabled = false;
      rerender();
      await act(async () => completeRead(false));
      act(staleToggle);
      expect(favorite.isRetired).toHaveBeenCalledOnce();
      expect(favorite.mutate).not.toHaveBeenCalled();
    });

    it('reads the heart for the climb on its own board and angle', () => {
      renderButtons(['favorite']);
      expect(favorite.statusArgs).toEqual(['kilter', 'climb-a', 40, { enabled: true }]);
    });

    it('adds a favourite through the shared toggle, from the server state', () => {
      favorite.serverFavorited = false;
      const { getByLabelText } = renderButtons(['favorite']);
      fireEvent.click(getByLabelText('playView.actionBar.addFavoriteAria'));
      // The toggle tracks the tap, in the direction it really goes.
      expect(favorite.mutate).toHaveBeenCalledWith(
        {
          input: { boardName: 'kilter', climbUuid: 'climb-a', angle: 40 },
          currentlyFavorited: false,
          tracking: { source: 'mini_player', layoutId: 1, connected: true },
        },
        expect.objectContaining({ onError: expect.any(Function) }),
      );
      expect(effects.hapticSelection).toHaveBeenCalledOnce();
      expect(effects.track).not.toHaveBeenCalled();
    });

    it('shows a favourite filled and removes it on a tap', () => {
      favorite.serverFavorited = true;
      const { getByLabelText, container } = renderButtons(['favorite']);
      expect(container.querySelector('[data-icon="favorite.fill"]')?.getAttribute('data-icon-color')).toBe('#E11D48');
      fireEvent.click(getByLabelText('playView.actionBar.removeFavoriteAria'));
      expect(favorite.mutate.mock.calls[0][0]).toMatchObject({ currentlyFavorited: true });
    });

    it('says so when the toggle fails', () => {
      const { getByLabelText } = renderButtons(['favorite']);
      fireEvent.click(getByLabelText('playView.actionBar.addFavoriteAria'));
      favorite.mutate.mock.calls[0][1].onError();
      expect(effects.showToast).toHaveBeenCalledWith('playView.favoriteError', 'error');
    });

    it('waits for a board before drawing a heart', () => {
      const { container } = renderButtons(['favorite'], { climbBoard: null });
      expect(container.querySelector('button')).toBeNull();
    });
  });

  it('Queue opens the queue sheet', () => {
    const { getByLabelText } = renderButtons(['queue']);
    fireEvent.click(getByLabelText('mobile.queueSnackbar.openAria'));
    expect(host.openQueueSheet).toHaveBeenCalledOnce();
    expect(effects.track).toHaveBeenCalledOnce();
    expect(effects.track).toHaveBeenCalledWith('Queue Sheet Opened', {
      surface: 'mini_player',
      boardType: 'kilter',
      from: 'current',
      upNextBucket: '0',
    });
  });

  it('Queue says the bar showed a preview while the last pick stands (Then-signposts)', () => {
    resetLastPickForTests();
    queue.currentClimbQueueItem = { uuid: 'item-current', climb: { uuid: 'climb-current' } };
    setLastPick({
      item: { uuid: 'item-a', climb },
      suggestionSource: null,
      commitOptions: undefined,
      mirrored: false,
      currentAtPick: 'item-current',
      wallAtPick: null,
      pickedAt: 0,
    });
    try {
      const { getByLabelText } = renderButtons(['queue']);
      fireEvent.click(getByLabelText('mobile.queueSnackbar.openAria'));
      expect(effects.track).toHaveBeenCalledWith(
        'Queue Sheet Opened',
        expect.objectContaining({ surface: 'mini_player', from: 'preview' }),
      );
    } finally {
      resetLastPickForTests();
      queue.currentClimbQueueItem = null;
    }
  });

  it("Share runs the player's share action for this climb and board, tagged as the MiniPlayer's", () => {
    const { getByLabelText } = renderButtons(['share']);
    expect(share.args).toEqual({
      climb,
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      angle: 40,
      source: 'mini_player',
    });
    fireEvent.click(getByLabelText('mobile.climbRow.share'));
    expect(share.handleShare).toHaveBeenCalledOnce();
  });

  describe('Angle', () => {
    it("shows the player's angle and opens the host's angle sheet for this climb", () => {
      const { getByLabelText } = renderButtons(['angle'], { angle: 55 });
      const pill = getByLabelText('mobile.angleSelector.buttonAria:55');
      expect(pill.textContent).toBe('55°');
      fireEvent.click(pill);
      expect(host.openAnglePicker).toHaveBeenCalledWith('climb-a');
    });

    it('asks for no per-angle grades for a climb drawn on another board', () => {
      const { getByLabelText } = renderButtons(['angle'], { angleClimbUuid: null });
      fireEvent.click(getByLabelText('mobile.angleSelector.buttonAria:40'));
      expect(host.openAnglePicker).toHaveBeenCalledWith(undefined);
    });

    it('draws nothing on a fixed-angle board', () => {
      const { container } = renderButtons(['angle'], { angle: null });
      expect(container.querySelector('button')).toBeNull();
    });
  });

  describe('⏮ ⏭', () => {
    it('walk the queue, and read disabled where there is nothing to move to', () => {
      const { getByLabelText } = renderButtons(['previous', 'next']);
      fireEvent.click(getByLabelText('playView.actionBar.previousAria'));
      expect(navigation.onPrevious).toHaveBeenCalledOnce();
      const next = getByLabelText('playView.actionBar.nextAria') as HTMLButtonElement;
      expect(next.disabled).toBe(true);
    });

    // Owner answer 2 on the then-signposts: a screen reader hears which list
    // each button walks. Spoken only: the glyphs and slots stay as they are.
    it('tell a screen reader which list they walk', () => {
      navigation.canNext = true;
      navigation.previousWalk = { kind: 'upNext' };
      navigation.nextWalk = { kind: 'list', name: 'Search results' };
      const { getByLabelText } = renderButtons(['previous', 'next']);
      fireEvent.click(getByLabelText('playView.track.nextIn:Search results'));
      expect(navigation.onNext).toHaveBeenCalledOnce();
      fireEvent.click(getByLabelText('playView.track.previousInQueue'));
      expect(navigation.onPrevious).toHaveBeenCalledOnce();
    });

    it('leave preview paging to the desktop pane while keeping Next usable', () => {
      navigation.currentClimbHome = 'detailPane';
      navigation.canNext = true;
      const { container, getByLabelText } = renderButtons(['next']);
      expect(container.querySelector('[data-track-pager]')).toBeNull();
      fireEvent.click(getByLabelText('playView.actionBar.nextAria'));
      expect(navigation.onNext).toHaveBeenCalledOnce();
    });

    it('page the list only while Next shows and the player is closed', () => {
      expect(renderButtons(['next']).container.querySelector('[data-track-pager]')).not.toBeNull();
      expect(renderButtons(['previous']).container.querySelector('[data-track-pager]')).toBeNull();
      navigation.playerOpen = true;
      expect(renderButtons(['next']).container.querySelector('[data-track-pager]')).toBeNull();
    });
  });

  describe('Mirror', () => {
    const tension: BoardConfig = { boardName: 'tension', layoutId: 10, sizeId: 1, setIds: '1,2', angle: 40 };
    const mirrorButton = (container: HTMLElement) =>
      container.querySelector('[data-testid="mini-player-slot-mirror"] button') as HTMLButtonElement | null;

    it('solo, records the exact current occurrence and reads its saved selection', () => {
      const { getByLabelText } = renderButtons(['mirror'], { climbBoard: tension });
      fireEvent.click(getByLabelText('playView.actionBar.mirrorAria'));
      expect(queue.mirrorCurrentClimb).toHaveBeenCalledWith(true, 'item-a');
      expect(effects.track).toHaveBeenCalledWith(
        'Mirror Climb',
        expect.objectContaining({ shared: false, isMirrored: true }),
      );
      const saved = { ...climb, mirrored: true };
      queue.currentClimbQueueItem = { uuid: 'item-a', climb: saved };
      const rendered = renderButtons(['mirror'], { climbBoard: tension, shownClimb: saved });
      expect(mirrorButton(rendered.container)?.getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(rendered.getByLabelText('playView.actionBar.unmirrorAria'));
      expect(queue.mirrorCurrentClimb).toHaveBeenLastCalledWith(false, 'item-a');
    });

    it('toggles from the latest head orientation rather than a stale rendered flag', () => {
      const { getByLabelText } = renderButtons(['mirror'], { climbBoard: tension });
      queue.currentClimbQueueItem = { uuid: 'item-a', climb: { ...climb, mirrored: true } };
      fireEvent.click(getByLabelText('playView.actionBar.mirrorAria'));
      expect(queue.mirrorCurrentClimb).toHaveBeenCalledWith(false, 'item-a');
    });

    it('uses the same guarded mutation for a crew', () => {
      queue.sessionId = 'session-1';
      const mirrored = { ...climb, mirrored: true };
      queue.currentClimbQueueItem = { uuid: 'item-a', climb: mirrored };
      const rendered = renderButtons(['mirror'], { climbBoard: tension, shownClimb: mirrored });
      fireEvent.click(rendered.getByLabelText('playView.actionBar.unmirrorAria'));
      expect(queue.mirrorCurrentClimb).toHaveBeenCalledWith(false, 'item-a');
      expect(effects.track).toHaveBeenCalledWith('Mirror Climb', expect.objectContaining({ shared: true }));
    });

    // Owner decision A: on the climber's last pick (a preview, not the queue's
    // current) Mirror flips the pick's own flip, the one the player puts back
    // when it reopens the pick; a preview's mirror never writes the queue.
    it('flips the last pick’s own mirror, never the queue', () => {
      resetLastPickForTests();
      queue.currentClimbQueueItem = { uuid: 'item-current', climb: { uuid: 'climb-current' } };
      setLastPick({
        item: { uuid: 'item-a', climb },
        suggestionSource: null,
        commitOptions: undefined,
        mirrored: false,
        currentAtPick: 'item-current',
        wallAtPick: null,
        pickedAt: 0,
      });
      try {
        const rendered = renderButtons(['mirror'], { climbBoard: tension });
        fireEvent.click(rendered.getByLabelText('playView.actionBar.mirrorAria'));
        expect(getLastPick()?.mirrored).toBe(true);
        expect(queue.mirrorCurrentClimb).not.toHaveBeenCalled();
        expect(effects.track).toHaveBeenCalledWith('Mirror Climb', expect.objectContaining({ isMirrored: true }));
      } finally {
        resetLastPickForTests();
      }
    });

    it('rejects a retained occurrence when another copy of the same climb is current', () => {
      const rendered = renderButtons(['mirror'], { climbBoard: tension });
      queue.currentClimbQueueItem = { uuid: 'item-a-repeat', climb };
      fireEvent.click(rendered.getByLabelText('playView.actionBar.mirrorAria'));
      expect(queue.mirrorCurrentClimb).not.toHaveBeenCalled();
      expect(effects.track).not.toHaveBeenCalled();
    });

    it('does nothing when the current occurrence disappears', () => {
      const rendered = renderButtons(['mirror'], { climbBoard: tension });
      queue.currentClimbQueueItem = null;
      fireEvent.click(rendered.getByLabelText('playView.actionBar.mirrorAria'));
      expect(queue.mirrorCurrentClimb).not.toHaveBeenCalled();
    });

    it('mirrors the current crew climb regardless of retired capture flags', () => {
      const previousMode = process.env.EXPO_PUBLIC_SCREENSHOT_MODE;
      const previousCommands = process.env.EXPO_PUBLIC_SCREENSHOT_CPP_COMMANDS;
      process.env.EXPO_PUBLIC_SCREENSHOT_MODE = '1';
      process.env.EXPO_PUBLIC_SCREENSHOT_CPP_COMMANDS = '{"hero-1":{"route":"/climbs?screenshotClimbId=real"}}';
      try {
        queue.sessionId = 'session-1';
        const { getByLabelText } = renderButtons(['mirror'], { climbBoard: tension });
        fireEvent.click(getByLabelText('playView.actionBar.mirrorAria'));
        expect(queue.mirrorCurrentClimb).toHaveBeenCalledOnce();
      } finally {
        if (previousMode === undefined) {
          delete process.env.EXPO_PUBLIC_SCREENSHOT_MODE;
        } else {
          process.env.EXPO_PUBLIC_SCREENSHOT_MODE = previousMode;
        }
        if (previousCommands === undefined) {
          delete process.env.EXPO_PUBLIC_SCREENSHOT_CPP_COMMANDS;
        } else {
          process.env.EXPO_PUBLIC_SCREENSHOT_CPP_COMMANDS = previousCommands;
        }
      }
    });

    it('waits for a board', () => {
      const { container } = renderButtons(['mirror'], { climbBoard: null });
      expect(container.querySelector('button')).toBeNull();
    });
  });
});

describe('MiniPlayer Mirror: the mirror result badge', () => {
  const tension: BoardConfig = { boardName: 'tension', layoutId: 10, sizeId: 1, setIds: '1,2', angle: 40 };
  const badgeOf = (container: HTMLElement) =>
    container.querySelector('[data-testid="mini-player-slot-mirror"] [data-testid="toggle-status-badge"]');

  beforeEach(() => {
    mirrorBadge.enabled = true;
    mirrorBadge.status = 'send';
    mirrorBadge.targets = [];
  });

  it('wears the mirror send on the wide bar and says it', () => {
    const { container, getByLabelText } = renderButtons(['mirror'], { climbBoard: tension, wideLayout: true });
    expect(badgeOf(container)?.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('check.small');
    expect(getByLabelText('playView.actionBar.mirrorBadgeSentAria')).toBeTruthy();
    expect(mirrorBadge.targets.at(-1)).toEqual({
      boardName: 'tension',
      climbUuid: 'climb-a',
      angle: 40,
      holdsRevisionNumber: null,
    });
  });

  it('never draws it on the iPhone bar', () => {
    const { container, getByLabelText } = renderButtons(['mirror'], { climbBoard: tension, wideLayout: false });
    expect(badgeOf(container)).toBeNull();
    expect(getByLabelText('playView.actionBar.mirrorAria')).toBeTruthy();
    expect(mirrorBadge.targets.every((target) => target === null)).toBe(true);
  });

  it('draws nothing with the switch off, or on a board that cannot mirror', () => {
    mirrorBadge.enabled = false;
    expect(badgeOf(renderButtons(['mirror'], { climbBoard: tension, wideLayout: true }).container)).toBeNull();
    mirrorBadge.enabled = true;
    const layout11: BoardConfig = { ...tension, layoutId: 11 };
    expect(badgeOf(renderButtons(['mirror'], { climbBoard: layout11, wideLayout: true }).container)).toBeNull();
  });
});
