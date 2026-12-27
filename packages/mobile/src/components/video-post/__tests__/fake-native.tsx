import { act } from '@testing-library/react';
import { useEffect, type ReactNode, type Ref } from 'react';
import type { CardActionRowProps } from '../../CardActionRow';
import type { InsetGroupedActionRowProps } from '../../InsetGroupedActionRow';
import type { SegmentedControlProps } from '../../SegmentedControl.types';
import type { LogToPost } from '../use-log-to-post';
import type { VideoPostTarget } from '../video-post-target';

type AppPhase = 'active' | 'inactive' | 'background';
type AppStateListener = (state: AppPhase) => void;

/** What the tests read back from the phone, and what they set on it. */
export const native = {
  os: 'ios' as 'ios' | 'android',
  fontScale: 1,
  window: { width: 400, height: 800 },
  said: [] as string[],
  appState: new Set<AppStateListener>(),
  appIs: 'active' as AppPhase,
  back: [] as (() => boolean)[],
};

export function resetNative() {
  Object.assign(native, {
    os: 'ios',
    fontScale: 1,
    window: { width: 400, height: 800 },
    said: [],
    back: [],
    appIs: 'active',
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
  onLayout?: (event: unknown) => void;
};

/** A box of 300 by 400. One that a screen reader can adjust gets a button for each way, and for each named action. */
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
  onLayout,
}: BoxProps) {
  useEffect(() => onLayout?.({ nativeEvent: { layout: { width: 300, height: 400 } } }), [onLayout]);
  const perform = (actionName: string) => onAccessibilityAction?.({ nativeEvent: { actionName } });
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
      {onAccessibilityAction ? (
        <>
          <button onClick={() => perform('increment')}>{`swipe up on ${testID}`}</button>
          <button onClick={() => perform('decrement')}>{`swipe down on ${testID}`}</button>
          {accessibilityActions.map(({ name, label }) =>
            label || name === 'activate' ? (
              <button key={name} onClick={() => perform(name)}>{`${label ?? 'double tap'}: ${testID}`}</button>
            ) : null,
          )}
        </>
      ) : null}
    </div>
  );
}

type WordsProps = { children?: ReactNode; testID?: string; numberOfLines?: number; adjustsFontSizeToFit?: boolean };
const Words = ({ children, testID, numberOfLines, adjustsFontSizeToFit }: WordsProps) => (
  <span data-testid={testID} data-lines={numberOfLines} data-shrinks={adjustsFontSizeToFit}>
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
  Icon: { Icon: () => null },
  PressableSurface: { PressableSurface: Pressable },
  ActivityIndicator: { ActivityIndicator: reactNative.ActivityIndicator },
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
    InsetGroupedActionRow: ({ label, onPress, loading }: InsetGroupedActionRowProps) => (
      <button onClick={onPress} disabled={loading}>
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
  NoBoard: { useBoardToPost: () => ({ board: null, boardName: 'kilter', list: 'ready', choices: null }) },
  /** A climber who has no log of the climb, on a server that finds one. What goes on which log is tested apart. */
  NoLog: {
    useLogToPost: (target: VideoPostTarget): LogToPost => {
      const log = { uuid: null, audience: 'public', target } as const;
      return {
        target,
        audience: 'public',
        picker: null,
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
        letGo: () => {},
      };
    },
  },
  InlineSheetError: {
    InlineSheetError: ({ message }: { message: string | null }) => (message ? <p role="alert">{message}</p> : null),
  },
};
