// @vitest-environment jsdom
// Where the player's bar draws Climb later (#6002), and that the wall button
// beside it is the one it always was.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';

type Styled = { children?: ReactNode; style?: unknown; testID?: string };
const saved = vi.hoisted(() => ({ value: false as boolean | null }));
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
    props: Styled & { onPress: () => void; accessibilityLabel: string; accessibilityState?: object },
  ) => {
    const style = typeof props.style === 'function' ? props.style({ pressed: false }) : props.style;
    return (
      <button
        type="button"
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        data-state={JSON.stringify(props.accessibilityState)}
        data-style={JSON.stringify(Object.assign({}, ...[style].flat(10).filter(Boolean)))}
        onClick={props.onPress}
      >
        {props.children}
      </button>
    );
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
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
vi.mock('../../../hooks/use-climb-later-saves', () => ({ useIsSavedForLater: () => saved.value }));
vi.mock('../use-workout-outcome-hold', () => ({}));

import { DEFAULT_PLAYER_BUTTONS } from '../../../lib/player-buttons';
import type { ClimbLaterPlace } from '../climb-later-on-player';
import { PlayDrawerActionBar } from '../PlayDrawerActionBar';
import type { PlayerClimbLater } from '../use-player-climb-later';
import { EMPTY_WALL_CONTROL } from '../wall-control';

type BarProps = ComponentProps<typeof PlayDrawerActionBar>;
const toggle = vi.fn();
const pressWall = vi.fn();
const holdWall = vi.fn();
const climbLater = (place: ClimbLaterPlace): PlayerClimbLater => ({
  target: { boardType: 'kilter', climbUuid: 'crimp', angle: 40, isMirror: false },
  offer: { isReady: true, place },
  toggle,
});
const noop = () => {};
const bar = (props: Partial<BarProps>) =>
  render(
    <PlayDrawerActionBar
      canSwipePrevious
      canSwipeNext
      isMirrored={false}
      supportsMirroring={false}
      isFavorited={false}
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
      onToggleFavorite={noop}
      onOpenQueue={noop}
      onShare={noop}
      onTickPress={noop}
      onTickLongPress={noop}
      {...props}
    />,
  );
const styleOf = (element: Element | null) => JSON.parse(element?.getAttribute('data-style') ?? '{}');
const beside = () => screen.queryByTestId('player-climb-later-beside');

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  saved.value = false;
});

describe.each([
  ['a phone', false],
  ['beside a MiniPlayer', true],
])('the bookmark on %s', (_where, miniPlayerMirrors) => {
  it('follows the wall button in its row, 8 points on, and is as tall as it is', () => {
    bar({ miniPlayerMirrors, climbLater: climbLater('besideWall') });
    const row = beside()?.parentElement ?? null;
    expect([...(row?.children ?? [])]).toEqual([screen.getByTestId('wall-button'), beside()]);
    expect(styleOf(row).gap).toBe(8);
    expect(styleOf(beside())).toMatchObject({ width: 44, height: 44, borderRadius: 22 });
  });

  it('leaves the row as tall as it was', () => {
    bar({ miniPlayerMirrors });
    const before = styleOf(screen.getByTestId('wall-button').parentElement);
    cleanup();
    bar({ miniPlayerMirrors, climbLater: climbLater('besideWall') });
    expect(styleOf(screen.getByTestId('wall-button').parentElement)).toEqual(before);
  });

  it('taps on its own, and so does the wall button', () => {
    bar({ miniPlayerMirrors, climbLater: climbLater('besideWall') });
    fireEvent.click(beside() as Element);
    expect(toggle).toHaveBeenCalledOnce();
    expect(pressWall).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('wall-button'));
    expect(pressWall).toHaveBeenCalledExactlyOnceWith('button');
    expect(holdWall).not.toHaveBeenCalled();
    fireEvent.contextMenu(screen.getByTestId('wall-button'));
    expect(pressWall).toHaveBeenCalledOnce();
    expect(holdWall).toHaveBeenCalledExactlyOnceWith('button');
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('is gone with a board connected, and under the busy-wall question', () => {
    bar({ miniPlayerMirrors, climbLater: climbLater(null) });
    expect(beside()).toBeNull();
    cleanup();
    bar({
      miniPlayerMirrors,
      climbLater: climbLater('besideWall'),
      commitButton: 'confirm',
      busyWall: {} as BarProps['busyWall'],
      onKeepTheirs: noop,
      onCommit: noop,
    });
    expect(screen.getByTestId('busy-wall')).toBeTruthy();
    expect(beside()).toBeNull();
  });

  it('gives way to Fell / Sent', () => {
    const workoutOutcome = {} as BarProps['workoutOutcome'];
    bar({ miniPlayerMirrors, climbLater: climbLater('besideWall'), workoutOutcome });
    expect(screen.getByTestId('fell-sent')).toBeTruthy();
    expect(beside()).toBeNull();
  });

  it('keeps Previous on ⏮ and Next on ⏭ beside the wall button in a timed block', () => {
    const [onPrevClick, onNextClick] = [vi.fn(), vi.fn()];
    const workoutOutcome = {} as BarProps['workoutOutcome'];
    bar({ miniPlayerMirrors, workoutOutcome, previousNext: true, onPrevClick, onNextClick });
    fireEvent.click(screen.getByTestId('play-drawer-previous'));
    expect(onPrevClick).toHaveBeenCalledOnce();
    expect(onNextClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('play-drawer-next'));
    expect(onPrevClick).toHaveBeenCalledOnce();
    expect(onNextClick).toHaveBeenCalledOnce();
  });

  it('has one wide button in the row without a wall button', () => {
    bar({ miniPlayerMirrors, showLightbulb: false, hasWall: false, climbLater: climbLater('alone') });
    const wide = screen.getByTestId('player-climb-later-wide');
    expect(styleOf(wide)).toMatchObject({ flex: 1, height: 44 });
    expect(wide.textContent).toBe('climbLater.title');
    expect(screen.queryByTestId('wall-button')).toBeNull();
    fireEvent.click(wide);
    expect(toggle).toHaveBeenCalledOnce();
  });
});

describe('the bookmark', () => {
  it('goes last in the bulb row', () => {
    bar({ boardControl: 'lightbulb', climbLater: climbLater('besideWall') });
    expect(beside()?.parentElement?.lastElementChild).toBe(beside());
    expect(screen.getByTestId('bulb')).toBeTruthy();
  });

  it('is violet, and grey with a filled glyph once saved', () => {
    bar({ climbLater: climbLater('besideWall') });
    expect(beside()?.querySelector('i')?.dataset.icon).toBe('save');
    const violet = styleOf(beside()).backgroundColor;
    cleanup();
    saved.value = true;
    bar({ climbLater: climbLater('besideWall') });
    expect(beside()?.querySelector('i')?.dataset.icon).toBe('saved.fill');
    expect(beside()?.dataset.state).toBe('{"selected":true}');
    expect(styleOf(beside()).backgroundColor).toBe('grey');
    expect(violet).not.toBe('grey');
  });

  it('says Saved on the wide button once it is, and is called what it shows', () => {
    for (const [isSaved, words] of [
      [false, 'climbLater.title'],
      [true, 'climbLater.saved'],
    ] as const) {
      saved.value = isSaved;
      bar({ showLightbulb: false, hasWall: false, climbLater: climbLater('alone') });
      const wide = screen.getByTestId('player-climb-later-wide');
      expect(wide.textContent).toBe(words);
      expect(wide.getAttribute('aria-label')).toBe(words);
      cleanup();
    }
  });

  it("is the climber's own button instead once they turn that on", () => {
    const buttons = {
      order: DEFAULT_PLAYER_BUTTONS.order,
      visible: {
        mirror: false,
        angle: false,
        playNext: false,
        climbLater: true,
        favorite: false,
        share: false,
        queue: false,
      },
    };
    bar({ buttons, climbLater: climbLater('besideWall') });
    expect(beside()).toBeNull();
    fireEvent.click(screen.getByTestId('player-climb-later'));
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('is not on the read-only bar of a signed-out reader', () => {
    bar({ viewer: 'anonymous', climbLater: climbLater('besideWall') });
    expect(beside()).toBeNull();
    expect(screen.queryByTestId('player-climb-later')).toBeNull();
  });
});
