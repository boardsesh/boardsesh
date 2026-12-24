import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareTopBar, type CompareTopBarProps } from '../video-compare/CompareTopBar';

/** The bar on top, and the player's parts under it: the stage, whose video it is, and the controls. */
export function WatchPage({ children, ...bar }: CompareTopBarProps & { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.page, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, spacing[2]) }]}>
      <CompareTopBar {...bar} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: storyColors.ground } });
