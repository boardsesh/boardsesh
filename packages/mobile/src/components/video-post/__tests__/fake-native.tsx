import { act } from '@testing-library/react';
import { useEffect, type ComponentProps, type ReactNode, type Ref } from 'react';
import type { AppMenuProps } from '../../AppMenu.types';
import type { ArtRowProps } from '../../ArtRow';
import type { BottomActionBarProps } from '../../BottomActionBar';
import type { CardActionRowProps } from '../../CardActionRow';
import type { ChromeIconButton as ChromeIconButtonView } from '../../ChromeIconButton';
import type { InsetGroupedActionRowProps } from '../../InsetGroupedActionRow';
import type { SegmentedControlProps } from '../../SegmentedControl.types';
import type { TextActionProps } from '../../TextAction';
import type { LogToPost } from '../use-log-to-post';
import type { VideoPostTarget } from '../video-post-target';

type AppPhase = 'active' | 'inactive' | 'background';
type AppStateListener = (state: AppPhase) => void;

/** What the tests read back from the phone, and what they set on it. */
export const native = {
  os: 'ios' as 'ios' | 'android',
  fontScale: 1,
  window: { width: 400, height: 800 },
  /** How wide a view with this test id is. The others are 300. */
  widths: {} as Record<string, number>,
  said: [] as string[],
  appState: new Set<AppStateListener>(),
  appIs: 'active' as AppPhase,
  back: [] as (() => boolean)[],
  /** Whether a bottom button waits a moment on a new page. Off, so that a test can tap on without a clock. */
  isGuarded: false,
};

export function resetNative() {
  Object.assign(native, {
    os: 'ios',
    fontScale: 1,
    window: { width: 400, height: 800 },
    widths: {},
    said: [],
    back: [],
    appIs: 'active',
    isGuarded: false,
  });
  native.appState.clear();
}
export const appGoes = (state: AppPhase) =>
  act(() => {
    native.appIs = state;
    native.appState.forEach((listener) => listener(state));
  });
/** Android's Back. The listener that was added last goes first. */
export const pressBack = () => act(() => void native.back.at(-1)?.());

type Style = Record<string, unknown> | null | undefined;
/** One style, or a list of them. The last one that sets something wins, as it does on the phone. */
// As deep as React Native's own, so a style in a style counts.
const flat = (style: Style | readonly Style[]): Record<string, unknown> => Object.assign({}, ...[style].flat(Infinity));
/** The style that a box, or the words, were last drawn with. */
export const styleOf = (drawn: Element | null): Record<string, unknown> =>
  JSON.parse(drawn?.getAttribute('data-style') ?? '{}');

type BoxProps = {
  ref?: Ref<HTMLDivElement>;
  children?: ReactNode;
  style?: Style | readonly Style[];
  testID?: string;
  pointerEvents?: string;
  accessible?: boolean;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityValue?: { text: string };
  accessibilityActions?: readonly { name: string; label?: string }[];
  accessibilityElementsHidden?: boolean;
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
  onAccessibilityTap?: () => void;
  onLayout?: (event: unknown) => void;
};

/** The actions that Android has a gesture for. An iPhone reads them out by these names. */
const STANDARD = ['activate', 'increment', 'decrement'];

/**
 * A box of 300 by 400. What a screen reader does with it are buttons: a double tap, a swipe up or down, and one for
 * each action in its menu. On an iPhone everything that is published is in that menu, by its raw name without a label.
 * Android's TalkBack only has the gestures that are published.
 */
export function Box({
  ref,
  children,
  style,
  testID,
  pointerEvents,
  accessibilityRole,
  accessibilityLabel,
  accessibilityValue,
  accessibilityActions = [],
  accessibilityElementsHidden,
  onAccessibilityAction,
  onAccessibilityTap,
  onLayout,
}: BoxProps) {
  const width = native.widths[testID ?? ''] ?? 300;
  useEffect(() => onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width, height: 400 } } }), [onLayout, width]);
  const perform = (actionName: string) => () => onAccessibilityAction?.({ nativeEvent: { actionName } });
  const isIos = native.os === 'ios';
  const has = (name: string) => accessibilityActions.some((action) => action.name === name);
  const doubleTap = isIos ? onAccessibilityTap : has('activate') && perform('activate');
  const canSwipe = (name: string) => onAccessibilityAction && (isIos ? accessibilityRole === 'adjustable' : has(name));
  const menu = accessibilityActions.filter(({ name }) => isIos || !STANDARD.includes(name));
  return (
    <div
      ref={ref}
      data-testid={testID}
      data-style={JSON.stringify(flat(style))}
      data-touch={pointerEvents}
      data-role={accessibilityRole}
      aria-label={accessibilityLabel}
      data-value={accessibilityValue?.text}
      aria-hidden={accessibilityElementsHidden || undefined}
    >
      {children}
      {doubleTap ? <button onClick={doubleTap}>{`double tap: ${testID}`}</button> : null}
      {canSwipe('increment') ? <button onClick={perform('increment')}>{`swipe up on ${testID}`}</button> : null}
      {canSwipe('decrement') ? <button onClick={perform('decrement')}>{`swipe down on ${testID}`}</button> : null}
      {onAccessibilityAction
        ? menu.map(({ name, label }) => (
            <button key={name} onClick={perform(name)}>{`${label ?? name}: ${testID}`}</button>
          ))
        : null}
    </div>
  );
}

type WordsProps = {
  children?: ReactNode;
  testID?: string;
  numberOfLines?: number;
  adjustsFontSizeToFit?: boolean;
  maxFontSizeMultiplier?: number;
};
const Words = ({ children, testID, numberOfLines, adjustsFontSizeToFit, maxFontSizeMultiplier }: WordsProps) => (
  <span
    data-testid={testID}
    data-lines={numberOfLines}
    data-shrinks={adjustsFontSizeToFit}
    data-largest={maxFontSizeMultiplier}
  >
    {children}
  </span>
);

type Pressed = {
  testID?: string;
  children?: ReactNode;
  hitSlop?: unknown;
  style?: Style | readonly Style[];
  accessibilityLabel?: string;
  accessibilityValue?: { text: string };
  accessibilityHint?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean; selected?: boolean };
  disabled?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  onPressOut?: () => void;
};
/** A right click is a long press, and the pointer going away is the finger leaving. */
export const Pressable = ({
  testID,
  children,
  hitSlop,
  style,
  accessibilityLabel,
  accessibilityValue,
  accessibilityHint,
  accessibilityRole = 'button',
  accessibilityState,
  disabled,
  onPress,
  onLongPress,
  onPressOut,
}: Pressed) => (
  <button
    data-testid={testID}
    role={accessibilityRole}
    aria-label={accessibilityLabel}
    data-style={JSON.stringify(flat(style))}
    data-slop={hitSlop ? JSON.stringify(hitSlop) : undefined}
    data-value={accessibilityValue?.text}
    title={accessibilityHint}
    aria-checked={accessibilityState?.checked}
    aria-selected={accessibilityState?.selected}
    disabled={disabled}
    onClick={onPress}
    onContextMenu={onLongPress}
    onMouseLeave={onPressOut}
  >
    {children}
  </button>
);

type Field = { value: string; accessibilityLabel?: string; onChangeText: (text: string) => void };
const Field = ({ value, accessibilityLabel, onChangeText }: Field) => (
  <textarea aria-label={accessibilityLabel} value={value} onChange={({ target }) => onChangeText(target.value)} />
);

/** Stands in for the `react-native` module. */
export const reactNative = {
  AccessibilityInfo: { announceForAccessibility: (words: string) => native.said.push(words) },
  ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel?: string }) => <i aria-label={accessibilityLabel} />,
  AppState: {
    get currentState() {
      return native.appIs;
    },
    addEventListener: (event: string, listener: AppStateListener) => {
      if (event === 'change') {
        native.appState.add(listener);
      }
      return { remove: () => native.appState.delete(listener) };
    },
  },
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      native.back.push(listener);
      return {
        remove: () => {
          native.back = native.back.filter((each) => each !== listener);
        },
      };
    },
  },
  PixelRatio: { getPixelSizeForLayoutSize: (points: number) => points * 3 },
  Platform: {
    get OS() {
      return native.os;
    },
    select: (choices: { default?: unknown }) => choices.default,
  },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ dark }: { dark: string }) => dark,
  Pressable,
  ScrollView: Box,
  StyleSheet: {
    create: <Styles,>(styles: Styles) => styles,
    absoluteFill: {},
    hairlineWidth: 1,
  },
  TextInput: Field,
  useWindowDimensions: () => ({ ...native.window, fontScale: native.fontScale }),
  View: Box,
};

/** The app's own controls, as plain buttons with their words in them. */
/** How often the page held on to the log it was on. */
export const pins = { count: 0 };
export const controls = {
  Text: { Text: Words },
  TextAction: {
    TextAction: ({ label, accessibilityLabel, onPress }: TextActionProps) => (
      <button aria-label={accessibilityLabel} onClick={onPress}>
        {label}
      </button>
    ),
  },
  Icon: { Icon: () => null },
  PressableSurface: { PressableSurface: Pressable },
  ActivityIndicator: { ActivityIndicator: reactNative.ActivityIndicator },
  /** The rows of the menu are there without opening it. */
  AppMenu: {
    AppMenu: ({ actions, accessibilityLabel, onSelectIndex }: AppMenuProps) => (
      <div role="menu" aria-label={accessibilityLabel}>
        {actions.map(({ label, disabled }, index) => (
          <button key={label} role="menuitem" disabled={disabled} onClick={() => onSelectIndex(index)}>
            {label}
          </button>
        ))}
      </div>
    ),
  },
  ArtRow: {
    ArtRow: ({ art, title, subtitle, onPress, testID }: ArtRowProps) => {
      const words = (
        <>
          {art}
          <b>{title}</b> <span>{subtitle}</span>
        </>
      );
      return <li data-testid={testID}>{onPress ? <button onClick={() => onPress()}>{words}</button> : words}</li>;
    },
  },
  BottomActionBar: {
    BottomActionBar: ({ note, actions }: BottomActionBarProps) => (
      <footer>
        {note}
        {actions.map(({ title, onPress, disabled, loading, testID }) => (
          <button key={title} onClick={onPress} disabled={disabled || loading} aria-busy={loading} data-testid={testID}>
            {title}
          </button>
        ))}
      </footer>
    ),
  },
  /** The real one, for a test that asks for it. */
  pressGuard: async (original: () => Promise<unknown>) => {
    const real = (await original()) as typeof import('../use-press-guard');
    return {
      ...real,
      usePressGuard: (page: string): ReturnType<typeof real.usePressGuard> => {
        const guard = real.usePressGuard(page);
        return native.isGuarded ? guard : (press) => press();
      },
    };
  },
  ChromeIconButton: {
    ChromeIconButton: ({
      accessibilityLabel,
      checked,
      disabled,
      onPress,
      testID,
    }: ComponentProps<typeof ChromeIconButtonView>) => (
      <button
        aria-label={accessibilityLabel}
        aria-checked={checked}
        role={checked === undefined ? undefined : 'switch'}
        disabled={disabled}
        onClick={onPress}
        data-testid={testID}
      />
    ),
  },
  NavigationChevron: { NavigationChevron: () => null },
  /** Without the catalogue, so a climb has the grade it came with or none. */
  ClimbCaption: {
    useClimbCaption: ({ climb, difficulty }: Pick<VideoPostTarget, 'climb' | 'difficulty'>) => {
      const name = climb.name || 'Unknown Climb';
      const titled = difficulty === null ? name : `${name} V3`;
      return { name, titled, line: `${titled} · ${climb.angle}°` };
    },
  },
  CardActionRow: {
    CardActionRow: ({ leading, primary, secondary, testID }: CardActionRowProps) => (
      <div data-testid={testID}>
        {leading}
        {secondary ? <button onClick={secondary.onPress}>{secondary.title}</button> : null}
        <button onClick={primary.onPress}>{primary.title}</button>
      </div>
    ),
  },
  InsetGroupedActionRow: {
    InsetGroupedActionRow: ({ label, onPress, loading, disabled }: InsetGroupedActionRowProps) => (
      <button onClick={onPress} disabled={loading || disabled}>
        {label}
      </button>
    ),
  },
  InsetGroupedList: {
    InsetGroupedList: ({ children }: { children?: ReactNode }) => <ul>{children}</ul>,
    insetGroupedRowStyles: {},
  },
  SegmentedControl: {
    SegmentedControl: ({ options, selectedKey, onSelect, accessibilityLabel }: SegmentedControlProps) => (
      <div role="radiogroup" aria-label={accessibilityLabel}>
        {options.map(({ key, label }) => (
          <button key={key} role="radio" aria-checked={key === selectedKey} onClick={() => onSelect(key)}>
            {label}
          </button>
        ))}
      </div>
    ),
  },
  ReadableColumn: { ReadableColumn: Box },
  /** A climber without a board that fits. The row and its guess have a test of their own. */
  NoBoard: {
    useBoardToPost: () => ({
      board: null,
      boardName: 'kilter',
      list: 'ready',
      isOpen: false,
      isLeftOpen: false,
      choices: null,
    }),
  },
  /** A climber who has no log of the climb, on a server that finds one. What goes on which log is tested apart. */
  NoLog: {
    useLogToPost: (target: VideoPostTarget): LogToPost => {
      const log = { uuid: null, audience: 'public', target } as const;
      return {
        target,
        audience: 'public',
        picker: null,
        existingUuid: null,
        on: { kind: 'waiting' },
        choices: {
          logs: [],
          list: 'ready',
          chosenUuid: undefined,
          newAngle: null,
          onPick: () => {},
          onAskAgain: () => {},
        },
        canPick: false,
        form: null,
        isWaiting: false,
        needsGrade: false,
        isChanged: false,
        pin: () => {
          pins.count += 1;
        },
        begin: () => async () => log,
        approve: () => null,
      };
    },
  },
  InlineSheetError: {
    InlineSheetError: ({ message }: { message: string | null }) => (message ? <p role="alert">{message}</p> : null),
  },
};
