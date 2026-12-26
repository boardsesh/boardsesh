// @vitest-environment jsdom
// The bookmark on the player's bar (#6002), in the heart's place, and the wall
// button's row, which has nothing beside it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';

type Styled = { children?: ReactNode; style?: unknown; testID?: string };
const list = vi.hoisted(() => ({ isSaved: false, status: 'ready' }));
vi.mock('react-native', () => {
  const flatten = (style: unknown): Record<string, unknown> => Object.assign({}, ...[style].flat(10).filter(Boolean));
  return {
    View: ({ children, style, testID }: Styled) => (
      <div data-testid={testID} data-style={JSON.stringify(flatten(style))}>
        {children}
      </div>
    ),
    Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: ({ dark }: { dark: string }) => dark,
    StyleSheet: { flatten, create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
  };
});
vi.mock('../../PressableSurface', () => ({
  PressableSurface: (
    props: Styled & {
      onPress: () => void;
      accessibilityLabel: string;
      accessibilityHint?: string;
      accessibilityState?: object;
      disabled?: boolean;
    },
  ) => {
    const style = typeof props.style === 'function' ? props.style({ pressed: false }) : props.style;
    return (
      <button
        type="button"
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        data-state={JSON.stringify(props.accessibilityState)}
        data-hint={props.accessibilityHint}
        data-style={JSON.stringify(Object.assign({}, ...[style].flat(10).filter(Boolean)))}
        disabled={props.disabled}
        onClick={props.onPress}
      >
        {props.children}
      </button>
    );
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../Icon', () => ({
  Icon: ({ name, size, color }: { name: string; size: number; color: string }) => (
    <i data-icon={name} data-size={size} data-color={color} />
  ),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../MirrorBadgeStatus', () => ({ MirrorBadgeStatus: () => null }));
vi.mock('../../ToggleStatusBadge', () => ({ ToggleStatusBadge: () => null, mirrorToggleLabel: () => '' }));
vi.mock('../AnglePill', () => ({ AnglePill: () => <b data-testid="angle" /> }));
vi.mock('../WorkoutOutcomeRow', () => ({ WorkoutOutcomeRow: () => <b data-testid="fell-sent" /> }));
vi.mock('../BusyWallQuestionGroup', () => ({ BusyWallQuestionGroup: () => <b data-testid="busy-wall" /> }));
vi.mock('../WallControlBulb', () => ({ WallControlBulb: () => <b data-testid="bulb" /> }));
vi.mock('../WallControlButton', () => ({
  WALL_CONTROL_HEIGHT: 44,
  WallControlButton: ({ onPress, onLongPress, spansRow = false }: Record<string, unknown>) => (
    <button
      type="button"
      data-testid="wall-button"
      data-spans={String(spansRow)}
      onClick={onPress as () => void}
      onContextMenu={onLongPress as () => void}
    />
  ),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'liquidGlass',
    brandColors: { primary: 'violet', primaryFill: '#6D28D9', primaryStrong: '#9784FF' },
    actionColors: {},
    systemColors: { label: 'label', tertiaryFill: 'grey' },
  }),
}));
vi.mock('../../../theme/variants', () => ({
  useVariantValue: <Value,>(values: { liquidGlass: Value }) => values.liquidGlass,
}));
vi.mock('../../../lib/haptics', () => ({ hapticMedium: vi.fn(), hapticSelection: vi.fn() }));
vi.mock('../../../hooks/use-climb-later-saves', () => ({
  useClimbLaterSave: () => ({ save: list.isSaved ? {} : undefined, isReady: true }),
  useClimbLaterStatus: () => list.status,
}));
vi.mock('../use-workout-outcome-hold', () => ({}));

import { PlayDrawerActionBar } from '../PlayDrawerActionBar';
import type { PlayerClimbLater } from '../use-player-climb-later';
import { EMPTY_WALL_CONTROL } from '../wall-control';

type BarProps = ComponentProps<typeof PlayDrawerActionBar>;
const toggle = vi.fn();
const pressWall = vi.fn();
const holdWall = vi.fn();
const climbLater: PlayerClimbLater = {
  target: { boardType: 'kilter', climbUuid: 'crimp', angle: 40, isMirror: false },
  toggle,
};
const noop = () => {};
const bar = (props: Partial<BarProps>) =>
  render(
    <PlayDrawerActionBar
      canSwipePrevious
      canSwipeNext
      isMirrored={false}
      supportsMirroring={false}
      remainingQueueCount={0}
      ascentCount={0}
      currentAngle={40}
      onOpenAngleSelector={noop}
      wallControl={{ ...EMPTY_WALL_CONTROL, state: 'connect' }}
      onWallControlPress={pressWall}
      onWallControlLongPress={holdWall}
      onPrevClick={noop}
      onNextClick={noop}
      onMirror={noop}
      onOpenQueue={noop}
      onShare={noop}
      onTickPress={noop}
      onTickLongPress={noop}
      {...props}
    />,
  );
const styleOf = (element: Element | null) => JSON.parse(element?.getAttribute('data-style') ?? '{}');
const bookmark = () => screen.queryByTestId('player-climb-later');
const primaryRow = () => screen.getByTestId('play-drawer-action-bar-primary-row');
/** The first row's five places, left to right. */
const places = () =>
  [...primaryRow().children].map((place) => {
    const glyph = place.querySelector('i')?.dataset.icon;
    return glyph ?? place.querySelector('[data-testid]')?.getAttribute('data-testid') ?? '';
  });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(list, { isSaved: false, status: 'ready' });
});

describe("the bookmark, in the heart's place", () => {
  it.each([
    ['connected', 'lit'],
    ['not connected', 'connect'],
    ['on a preview', 'put_on_wall'],
  ] as const)('is second in the row with the board %s, and Share and Queue are where they were', (_board, state) => {
    bar({ wallControl: { ...EMPTY_WALL_CONTROL, state }, climbLater });
    expect(places()).toEqual(['angle', 'save', 'tick.fill', 'share', 'queue']);
  });

  it('is as big as the glyphs beside it, and as neutral until the climb is saved', () => {
    bar({ climbLater });
    const glyph = bookmark()?.querySelector('i');
    const share = primaryRow().querySelector<HTMLElement>('[data-icon="share"]');
    expect(glyph?.dataset).toMatchObject({ size: share?.dataset.size, color: share?.dataset.color });
    expect(styleOf(bookmark())).toEqual(styleOf(share?.closest('button') ?? null));
  });

  it('fills once saved, and says so with more than its colour', () => {
    bar({ climbLater });
    expect(bookmark()?.querySelector('i')?.dataset).toMatchObject({ icon: 'save' });
    expect(bookmark()?.dataset).toMatchObject({ hint: 'climbLater.hint' });
    expect(JSON.parse(bookmark()?.dataset.state ?? '{}')).toMatchObject({ selected: false });
    cleanup();
    list.isSaved = true;
    bar({ climbLater });
    expect(bookmark()?.querySelector('i')?.dataset).toMatchObject({ icon: 'saved.fill', color: 'violet' });
    expect(bookmark()?.getAttribute('aria-label')).toBe('climbLater.title');
    expect(bookmark()?.dataset.hint).toBeUndefined();
    expect(JSON.parse(bookmark()?.dataset.state ?? '{}')).toMatchObject({ selected: true });
  });

  it('taps on its own, and so does the wall button', () => {
    bar({ climbLater });
    fireEvent.click(bookmark() as Element);
    expect(toggle).toHaveBeenCalledOnce();
    expect(pressWall).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('wall-button'));
    expect(pressWall).toHaveBeenCalledExactlyOnceWith('button');
    fireEvent.contextMenu(screen.getByTestId('wall-button'));
    expect(holdWall).toHaveBeenCalledExactlyOnceWith('button');
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('keeps its place on a server without Climb later, greyed out: there is no heart to take it', () => {
    list.status = 'unsupported';
    bar({ climbLater });
    expect(places()[1]).toBe('save');
    fireEvent.click(bookmark() as Element);
    expect(toggle).not.toHaveBeenCalled();
    expect(JSON.parse(bookmark()?.dataset.state ?? '{}')).toMatchObject({ disabled: true });
  });

  it('is not on the read-only bar of a signed-out reader', () => {
    bar({ viewer: 'anonymous', climbLater });
    expect(bookmark()).toBeNull();
  });
});

describe.each([
  ['a phone', false],
  ['beside a MiniPlayer', true],
])('the wall button on %s', (_where, miniPlayerMirrors) => {
  const wallRow = () => screen.getByTestId('wall-button').parentElement as HTMLElement;

  it.each([
    ['to connect', { state: 'connect' }],
    ['while it connects', { state: 'connect', pending: true }],
    ['connected', { state: 'lit' }],
    ['to put a climb on the wall', { state: 'put_on_wall' }],
    ['to switch board', { state: 'switch_board' }],
  ] as const)('has its row to itself %s, as it has with no Climb later at all', (_state, change) => {
    const wallControl = { ...EMPTY_WALL_CONTROL, ...change };
    bar({ miniPlayerMirrors, wallControl });
    const before = { spans: screen.getByTestId('wall-button').dataset.spans, row: styleOf(wallRow()) };
    cleanup();
    bar({ miniPlayerMirrors, wallControl, climbLater });
    expect([...wallRow().children]).toEqual([screen.getByTestId('wall-button')]);
    expect(screen.getByTestId('wall-button').dataset.spans).toBe(before.spans);
    expect(before.spans).toBe(String(!miniPlayerMirrors));
    expect(styleOf(wallRow())).toEqual(before.row);
  });

  it('leaves no row behind where there is no wall to light', () => {
    bar({ miniPlayerMirrors, showLightbulb: false, hasWall: false, climbLater });
    expect(screen.queryByTestId('wall-button')).toBeNull();
    expect(screen.queryAllByTestId('player-climb-later')).toHaveLength(miniPlayerMirrors ? 0 : 1);
  });
});

describe('a timed block', () => {
  it('has Previous on ⏮ and Next on ⏭ beside the wall button', () => {
    const [onPrevClick, onNextClick] = [vi.fn(), vi.fn()];
    const workoutOutcome = {} as BarProps['workoutOutcome'];
    bar({ workoutOutcome, previousNext: true, onPrevClick, onNextClick });
    fireEvent.click(screen.getByTestId('play-drawer-previous'));
    expect(onPrevClick).toHaveBeenCalledOnce();
    expect(onNextClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('play-drawer-next'));
    expect(onPrevClick).toHaveBeenCalledOnce();
    expect(onNextClick).toHaveBeenCalledOnce();
  });
});
