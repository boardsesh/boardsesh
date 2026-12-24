// DOM stand-ins for the native pieces the climbers views are built from.
import { createElement, type ReactNode } from 'react';

type Children = { children?: ReactNode };
type Pressable = Children & {
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
};

export const screenSize = { fontScale: 1 };

export const reactNative = {
  ActivityIndicator: () => null,
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  useWindowDimensions: () => ({ width: 393, height: 852, scale: 3, fontScale: screenSize.fontScale }),
  StyleSheet: {
    create: (styles: unknown) => styles,
    flatten: (style: unknown) => style,
    hairlineWidth: 1,
  },
  View: ({ children, testID, accessibilityLabel }: Children & { testID?: string; accessibilityLabel?: string }) =>
    createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
};

export const text = { Text: ({ children }: Children) => createElement('span', null, children) };
export const icon = { Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) };
export const avatar = { Avatar: () => null };
export const pressable = {
  PressableSurface: ({ children, onPress, disabled, testID, accessibilityLabel, accessibilityState }: Pressable) =>
    createElement(
      'button',
      {
        type: 'button',
        onClick: onPress,
        disabled,
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        'aria-pressed': accessibilityState?.selected,
      },
      children,
    ),
};
export const button = {
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) =>
    createElement('button', { type: 'button', onClick: onPress, disabled }, title),
};
export const cardActionRow = {
  CardActionRow: ({ primary }: { primary: { title: string; onPress: () => void } }) =>
    createElement('button', { type: 'button', onClick: primary.onPress }, primary.title),
};
export const theme = {
  useTheme: () => ({ brandColors: { primary: '#primary', primaryFill: '#fill', error: '#error' }, systemColors: {} }),
};
// One object, like the memoised one it stands in for: a new one each render would redraw every row.
const vGrades = {
  gradeFormat: 'v-grade',
  formatGrade: (difficulty: string | null | undefined) => difficulty ?? null,
  formatGradeByDifficultyId: (id: number | null | undefined) => (id == null ? null : `V${id}`),
};
export const gradeFormat = { useGradeFormat: () => vGrades };
