// The Logbook screen's frame: a solid pushed header titled Logbook with the
// climb-name search in it, then the capsule row and the list (LogbookView) in
// one readable column. The bar and one capsule row are all the chrome. The
// screen and its stories both draw through this, so they cannot drift apart.

import { Stack, type NativeStackNavigationOptions } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { HeaderSearchBarOptions } from '../../hooks/use-header-search-field';
import { useTheme } from '../../providers/theme-provider';
import { LogbookView, type LogbookViewProps } from './LogbookView';

/** Layout the screen fixes: no composed header, no root header, nothing to measure. */
type ScreenLayoutProps =
  | 'hasComposedHeader'
  | 'header'
  | 'headerMeasured'
  | 'nativeRootHeader'
  | 'headerHeight'
  | 'scrollHeaderInset'
  | 'scrollEdge'
  | 'handleScroll';

export type LogbookScreenViewProps = Omit<LogbookViewProps, ScreenLayoutProps> & {
  title: string;
  /** The bar's search field (`useHeaderSearchField`). */
  searchBarOptions: HeaderSearchBarOptions | undefined;
};

/**
 * The bar, like the other pushed profile screens: solid, not translucent, with
 * a back button to wherever it was pushed from. No search key, so the route
 * can set these over a spinner or placard without wiping the field.
 */
export function logbookScreenOptions(title: string): NativeStackNavigationOptions {
  return {
    headerShown: true,
    headerTransparent: false,
    headerBlurEffect: undefined,
    headerLargeTitle: false,
    title,
  };
}

export function LogbookScreenView({ title, searchBarOptions, ...listProps }: LogbookScreenViewProps) {
  const { systemColors } = useTheme();
  const options = useMemo(
    (): NativeStackNavigationOptions => ({ ...logbookScreenOptions(title), headerSearchBarOptions: searchBarOptions }),
    [title, searchBarOptions],
  );
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <Stack.Screen options={options} />
      {/* The header is opaque, so the controls and list start below it on every
          platform: no inset to measure and no content to scroll beneath it. */}
      <LogbookView
        {...listProps}
        hasComposedHeader={false}
        headerMeasured
        nativeRootHeader={false}
        headerHeight={0}
        scrollHeaderInset={0}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
