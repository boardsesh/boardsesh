// @vitest-environment jsdom
// A Climb later tap in the player, from the button down to the store and the
// request, and what the top bar says about it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { ADD_CLIMB_LATER } from '@boardsesh/graphql/operations';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  push: vi.fn(),
  tell: vi.fn(async () => {}),
  announce: vi.fn(),
  hapticSelection: vi.fn(),
  hapticError: vi.fn(),
  screenReader: false,
  toast: vi.fn(),
  dismissTo: vi.fn(),
  /** The app's own pages, bottom first. */
  pages: ['(tabs)', 'play'],
}));
vi.mock('react-native', () => ({
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>,
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: (props: {
    children?: ReactNode;
    onPress: () => void;
    testID: string;
    accessibilityLabel: string;
    accessibilityState?: { selected: boolean };
  }) => (
    <button
      type="button"
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      aria-pressed={props.accessibilityState?.selected}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock('../../drawer-action-bar/DrawerActionBar', () => ({ ActionButton: () => null }));
vi.mock('../WallControlButton', () => ({ WALL_CONTROL_HEIGHT: 44 }));
vi.mock('../PlayListContext', () => ({
  PlayListContext: ({ parts, caption }: { parts: { name: string } | null; caption: string | null }) => (
    <>
      <p data-testid="track">{parts?.name}</p>
      <p data-testid="caption">{caption}</p>
    </>
  ),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    colorScheme: 'dark',
    brandColors: { primary: '#6D28D9', primaryFill: '#6D28D9', primaryStrong: '#9784FF' },
    systemColors: {},
    variant: 'liquidGlass',
    typography: { caption2: { fontSize: 11, lineHeight: 13 } },
  }),
}));
vi.mock('../../../hooks/use-capped-text-props', () => ({ useCappedTextProps: () => ({}) }));
vi.mock('../../../hooks/use-screen-reader-enabled', () => ({ useScreenReaderEnabled: () => mocks.screenReader }));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => mocks.tell }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../hooks/climb-later-offline-writes', () => ({}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: mocks.announce }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: mocks.hapticSelection, hapticError: mocks.hapticError }));
const router = { push: mocks.push, dismissTo: mocks.dismissTo };
const navigationRef = {
  isReady: () => true,
  getCurrentRoute: () => ({ name: mocks.pages.at(-1) }),
  getRootState: () => ({ key: 'app', index: mocks.pages.length - 1, routes: mocks.pages.map((name) => ({ name })) }),
};
vi.mock('expo-router', () => ({ useRouter: () => router, useNavigationContainerRef: () => navigationRef }));
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));

import { startClimbLaterSession } from '../../../lib/climb-later/climb-later-session';
import { publishSheetVisibility } from '../../../lib/sheet-visibility-store';
import type { DismissSurfaceAndWait } from '../../create-climb/use-create-climb-navigation';
import { CLIMB_LATER_LINE_MS, PlayerTopCaption } from '../PlayerTopCaption';
import { PlayerClimbLaterBookmark } from '../PlayerClimbLaterButton';
import { resolveTopBarCaption } from '../top-bar-caption';
import { usePlayerClimbLater } from '../use-player-climb-later';

const BOARD = { boardName: 'kilter', angle: 40 };
const CRIMP = { uuid: 'crimp', name: 'Crimp Line', boardType: 'kilter', mirrored: false };
const SLOPER = { uuid: 'sloper', name: 'Sloper Line', boardType: 'kilter', mirrored: false };
const FRAME = { left: 44, right: 44, measured: true };
const PARTS = { name: 'Projects', count: '4 of 23', accessibilityLabel: 'Projects, 4 of 23' };
const NO_CAPTIONS = {
  busyWallCaption: null,
  letsGoCaption: null,
  crewPutUpCaption: null,
  otherBoardCaption: null,
  outageCaption: null,
  previewNote: null,
  browseCaption: null,
  upNextFirstCaption: null,
};

let playerRenders = 0;
type PlayerProps = {
  climb?: typeof CRIMP;
  isMirrored?: boolean;
  isSignedIn?: boolean;
  isPane?: boolean;
  captions?: Partial<Record<keyof typeof NO_CAPTIONS, string>>;
  dismissPlayerAndWait?: DismissSurfaceAndWait;
};
/** The parts of the player that Climb later touches, wired as `PlayCore` does. */
function Player({
  climb = CRIMP,
  isMirrored = false,
  isSignedIn = true,
  isPane = false,
  captions,
  dismissPlayerAndWait,
}: PlayerProps) {
  playerRenders += 1;
  const { climbLater, climbLaterLine } = usePlayerClimbLater({
    climb,
    boardConfig: BOARD,
    isMirrored,
    isPane,
    isSignedIn,
    isBoardConnected: false,
    isConnecting: false,
    wallState: 'connect',
    hasBoard: true,
    hasBluetooth: true,
    boardHasLights: true,
  });
  return (
    <>
      <PlayerTopCaption
        parts={PARTS}
        caption={resolveTopBarCaption({ ...NO_CAPTIONS, ...captions })}
        frame={FRAME}
        height={44}
        {...climbLaterLine}
        dismissPlayerAndWait={dismissPlayerAndWait}
      />
      {climbLater.offer.place === 'besideWall' ? <PlayerClimbLaterBookmark climbLater={climbLater} /> : null}
    </>
  );
}

const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
const settle = () => act(async () => vi.advanceTimersByTimeAsync(0));
const bookmark = () => screen.getByTestId('player-climb-later-beside');
const tap = () => fireEvent.click(bookmark());
const line = () => screen.queryByTestId('player-climb-later-line')?.textContent ?? null;
const SAVED_LINE = 'climbLater.savedTo · climbLater.seeList';
const FULL = { response: { errors: [{ message: 'full', extensions: { code: 'CLIMB_LATER_FULL' } }] } };

let end: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.screenReader = false;
  mocks.pages = ['(tabs)', 'play'];
  mocks.request.mockReset().mockResolvedValue({});
  playerRenders = 0;
  end = startClimbLaterSession({ userId: 'viewer', queryClient: new QueryClient(), offlineEnabled: () => false });
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
});
afterEach(() => {
  cleanup();
  end();
  publishSheetVisibility(false);
  climbLaterStore.reset();
  vi.useRealTimers();
});

describe('a tap on the bookmark', () => {
  it('saves the climb as the player shows it, and says so for a moment', async () => {
    render(<Player isMirrored captions={{ browseCaption: 'Only you see this' }} />);
    expect(bookmark().getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('caption').textContent).toBe('Only you see this');

    tap();
    expect(line()).toBe(SAVED_LINE);
    expect(screen.getByTestId('caption').textContent).toBe('');
    expect(screen.getByTestId('track').textContent).toBe('Projects');
    expect(bookmark().getAttribute('aria-pressed')).toBe('true');
    expect(bookmark().querySelector('i')?.dataset.icon).toBe('saved.fill');
    expect(mocks.hapticSelection).toHaveBeenCalledOnce();
    expect(mocks.announce).toHaveBeenCalledExactlyOnceWith('climbLater.savedTo');
    await settle();
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith(ADD_CLIMB_LATER, {
      input: expect.objectContaining({ boardType: 'kilter', climbUuid: 'crimp', angle: 40, isMirror: true }),
    });

    wait(CLIMB_LATER_LINE_MS - 1);
    expect(line()).toBe(SAVED_LINE);
    wait(1);
    expect(line()).toBeNull();
    expect(screen.getByTestId('caption').textContent).toBe('Only you see this');
  });

  it('renders neither the player nor its board', async () => {
    render(<Player />);
    const before = playerRenders;
    tap();
    await settle();
    tap();
    await settle();
    wait(CLIMB_LATER_LINE_MS);
    expect(playerRenders).toBe(before);
  });

  it('takes a saved climb off, with nothing to follow', () => {
    render(<Player />);
    tap();
    tap();
    expect(line()).toBe('climbLater.removedFrom');
    expect(screen.queryByTestId('player-climb-later-see-list')).toBeNull();
    expect(bookmark().getAttribute('aria-pressed')).toBe('false');
  });

  it('starts the moment again with the next tap', () => {
    render(<Player />);
    tap();
    wait(CLIMB_LATER_LINE_MS - 1);
    tap();
    wait(CLIMB_LATER_LINE_MS - 1);
    expect(line()).toBe('climbLater.removedFrom');
  });

  it('keeps the line up while a screen reader is on', () => {
    mocks.screenReader = true;
    render(<Player />);
    tap();
    wait(CLIMB_LATER_LINE_MS * 10);
    expect(line()).toBe(SAVED_LINE);
    expect(screen.getByTestId('player-climb-later-see-list').getAttribute('aria-label')).toBe(
      'climbLater.savedTo. climbLater.seeList',
    );
  });
});

describe('the line in the top bar', () => {
  it.each(['busyWallCaption', 'letsGoCaption', 'crewPutUpCaption', 'outageCaption'] as const)(
    'gives way to %s, and does not come back late',
    (caption) => {
      const { rerender } = render(<Player captions={{ [caption]: 'Now' }} />);
      tap();
      expect(line()).toBeNull();
      expect(screen.getByTestId('caption').textContent).toBe('Now');
      wait(CLIMB_LATER_LINE_MS);
      rerender(<Player />);
      expect(line()).toBeNull();
    },
  );

  it.each(['otherBoardCaption', 'previewNote', 'browseCaption', 'upNextFirstCaption'] as const)(
    'stands in for %s, which is there all the time',
    (caption) => {
      render(<Player captions={{ [caption]: 'A standing note' }} />);
      tap();
      expect(line()).toBe(SAVED_LINE);
      expect(screen.getByTestId('caption').textContent).toBe('');
    },
  );
});

describe('a save that is lost', () => {
  const loseWith = (error: unknown) => mocks.request.mockRejectedValue(error);
  const failLater = () => {
    let reject = (_error: unknown) => {};
    mocks.request.mockReturnValue(new Promise((_resolve, refuse) => (reject = refuse)));
    return async (error: unknown) => {
      await act(async () => reject(error));
      await settle();
    };
  };

  it('says it failed, and the bookmark goes back', async () => {
    loseWith(new Error('no'));
    render(<Player />);
    tap();
    await settle();
    expect(line()).toBe('climbLater.errors.failed');
    expect(bookmark().getAttribute('aria-pressed')).toBe('false');
    expect(mocks.hapticError).toHaveBeenCalledOnce();
    expect(mocks.announce).toHaveBeenLastCalledWith('climbLater.errors.failed');
    expect(mocks.tell).not.toHaveBeenCalled();
  });

  it('gives a full list both lines, and leads there', async () => {
    loseWith(FULL);
    render(<Player />);
    tap();
    await settle();
    expect(line()).toBe('climbLater.errors.full · climbLater.seeList');
    expect(screen.getByTestId('track').textContent).toBe('');
  });

  it.each([
    ['save', false, FULL, 'climbLater.errors.full'],
    ['removal', true, new Error('no'), 'climbLater.errors.notRemoved'],
  ])('names the climb of a lost %s in a dialog once another one is on screen', async (_lost, isSaved, error, words) => {
    const { rerender } = render(<Player />);
    if (isSaved) {
      tap();
      await settle();
    }
    const fail = failLater();
    tap();
    rerender(<Player climb={SLOPER} />);
    await fail(error);
    expect(line()).toBeNull();
    expect(mocks.tell).toHaveBeenCalledExactlyOnceWith(words, 'Crimp Line');
    expect(mocks.announce).not.toHaveBeenCalledWith(words);
  });

  it('says a climb it could not take off is still saved, not that a save was lost', async () => {
    render(<Player />);
    tap();
    await settle();
    loseWith(new Error('no'));
    tap();
    expect(line()).toBe('climbLater.removedFrom');
    await settle();
    expect(line()).toBe('climbLater.errors.notRemoved');
    expect(screen.queryByTestId('player-climb-later-see-list')).toBeNull();
    expect(bookmark().getAttribute('aria-pressed')).toBe('true');
    expect(mocks.announce).toHaveBeenLastCalledWith('climbLater.errors.notRemoved');
  });

  // One place says it, wherever the climber is by then.
  const saidIn = () => [
    ...(line()?.includes('errors') ? ['line'] : []),
    ...mocks.tell.mock.calls.map(() => 'dialog'),
    ...mocks.toast.mock.calls.map(() => 'toast'),
  ];
  it.each<[string, PlayerProps, (view: ReturnType<typeof render>) => void, string]>([
    ['in the top bar, on the player', {}, () => {}, 'line'],
    [
      'in a toast, back in the tabs',
      {},
      ({ unmount }) => {
        unmount();
        mocks.pages = ['(tabs)'];
      },
      'toast',
    ],
    [
      'in a dialog, with the player closed over another modal',
      {},
      ({ unmount }) => {
        unmount();
        mocks.pages = ['(tabs)', 'wall-display'];
      },
      'dialog',
    ],
    ['in a dialog, under a page over the player', {}, () => (mocks.pages = ['(tabs)', 'play', 'compare']), 'dialog'],
    ['in a dialog, under a sheet over the player', {}, () => publishSheetVisibility(true), 'dialog'],
    [
      'in a dialog, while the wall has the line',
      {},
      ({ rerender }) => rerender(<Player captions={{ busyWallCaption: 'Sam is up' }} />),
      'dialog',
    ],
    ['in the top bar of the pane', { isPane: true }, () => (mocks.pages = ['(tabs)']), 'line'],
    [
      'in a dialog, under a page over the pane',
      { isPane: true },
      () => (mocks.pages = ['(tabs)', 'compare']),
      'dialog',
    ],
  ])('is said once: %s', async (_place, props, move, expected) => {
    const fail = failLater();
    const view = render(<Player {...props} />);
    tap();
    act(() => move(view));
    await fail(new Error('no'));
    expect(saidIn()).toEqual([expected]);
  });
});

describe('a change of climb', () => {
  it('leaves the words behind, for good', () => {
    const { rerender } = render(<Player />);
    tap();
    rerender(<Player climb={SLOPER} />);
    expect(line()).toBeNull();
    expect(bookmark().getAttribute('aria-pressed')).toBe('false');
    rerender(<Player />);
    expect(line()).toBeNull();
    expect(bookmark().getAttribute('aria-pressed')).toBe('true');
  });

  it('never shows the last words over the next climb, not for one frame', () => {
    const seen: (string | null)[] = [];
    const Watched = (props: PlayerProps) => (
      <div
        ref={(node) => {
          // A ref runs in the commit, before the player's own clean-up has rendered again.
          seen.push(node?.querySelector('[data-testid="player-climb-later-line"]')?.textContent ?? null);
        }}
      >
        <Player {...props} />
      </div>
    );
    const { rerender } = render(<Watched />);
    tap();
    seen.length = 0;
    rerender(<Watched climb={SLOPER} />);
    expect(seen.at(-1)).toBeNull();
  });
});

describe('with nothing to offer', () => {
  it('draws no button signed out, before the list has loaded, or on a server without it', () => {
    const { rerender } = render(<Player isSignedIn={false} />);
    expect(screen.queryByTestId('player-climb-later-beside')).toBeNull();
    act(() => climbLaterStore.reset());
    rerender(<Player />);
    expect(screen.queryByTestId('player-climb-later-beside')).toBeNull();
    act(() => climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp()));
    expect(bookmark()).toBeTruthy();
    act(() => climbLaterStore.markUnsupported());
    expect(screen.queryByTestId('player-climb-later-beside')).toBeNull();
  });
});

describe('See list', () => {
  const LIST = [
    { pathname: '/(tabs)/discover/smart/[type]', params: { type: 'CLIMB_LATER', source: 'player' } },
    { withAnchor: true },
  ];
  const seeList = () => fireEvent.click(screen.getByTestId('player-climb-later-see-list'));

  it('closes the player first, then opens the list once', async () => {
    let close = (_result: { status: 'dismissed' }) => {};
    const dismissPlayerAndWait = vi.fn(() => new Promise((resolve) => (close = resolve)));
    render(<Player dismissPlayerAndWait={dismissPlayerAndWait as unknown as DismissSurfaceAndWait} />);
    tap();
    seeList();
    seeList();
    expect(dismissPlayerAndWait).toHaveBeenCalledOnce();
    expect(mocks.push).not.toHaveBeenCalled();
    mocks.pages = ['(tabs)'];
    await act(async () => close({ status: 'dismissed' }));
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(...LIST);
  });

  it('goes back to the tabs from a player opened on a page over them', async () => {
    mocks.pages = ['(tabs)', 'users/[userId]/index', 'play'];
    const dismissPlayerAndWait = vi.fn(async () => {
      mocks.pages = ['(tabs)', 'users/[userId]/index'];
      return { status: 'dismissed' as const };
    });
    render(<Player dismissPlayerAndWait={dismissPlayerAndWait as unknown as DismissSurfaceAndWait} />);
    tap();
    seeList();
    await settle();
    expect(mocks.dismissTo).toHaveBeenCalledExactlyOnceWith(...LIST);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('opens it beside the pane, which stays', () => {
    mocks.pages = ['(tabs)'];
    render(<Player isPane />);
    tap();
    seeList();
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(...LIST);
  });
});
