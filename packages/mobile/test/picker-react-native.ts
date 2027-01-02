import { createElement, type ReactNode } from 'react';

type Children = { children?: ReactNode };

/** What the board picker's suites mock `react-native` with. */
export const pickerReactNative = {
  Platform: { OS: 'ios' },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  Dimensions: { get: () => ({ width: 393, height: 852 }) },
  useWindowDimensions: () => ({ width: 393, height: 852, fontScale: 1 }),
  View: ({ children }: Children) => createElement('div', { 'data-native-view': true }, children),
  ScrollView: ({ children }: Children) => createElement('div', null, children),
  Pressable: ({ children, onPress }: Children & { onPress?: () => void }) =>
    createElement('button', { onClick: onPress, type: 'button' }, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
  },
};
