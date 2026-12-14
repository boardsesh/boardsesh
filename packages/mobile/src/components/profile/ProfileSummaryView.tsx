// SPIKE (profile redesign): one vertical scroll, no in-page tabs. A ScrollView for the spike;
// the build would be a FlashList of sections with the board art loaded below the fold.
import { memo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { SHELF_SECTION_GAP } from '../ShelfHeader';

export type ProfileSummarySection = {
  key: string;
  node: ReactNode;
  /** `card`: a headerless card sits 16pt under what precedes it; `shelf` (default): 28pt. */
  rhythm?: 'card' | 'shelf';
};

export type ProfileSummaryViewProps = {
  topInset: number;
  bottomInset: number;
  nativeRootHeader: boolean;
  hero: ReactNode;
  sections: readonly ProfileSummarySection[];
  footer?: ReactNode;
};

export const ProfileSummaryView = memo(function ProfileSummaryView({
  topInset,
  bottomInset,
  nativeRootHeader,
  hero,
  sections,
  footer,
}: ProfileSummaryViewProps) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior={nativeRootHeader ? 'automatic' : 'never'}
      contentContainerStyle={{ paddingTop: topInset, paddingBottom: bottomInset + spacing[8] }}
      scrollIndicatorInsets={{ top: topInset }}
      // The hero's wash reaches up behind the transparent bar; let it.
      style={styles.scroll}
    >
      {hero}
      {sections.map((section) => (
        <View key={section.key} style={section.rhythm === 'card' ? styles.card : styles.shelf}>
          {section.node}
        </View>
      ))}
      {footer}
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  scroll: { overflow: 'visible' },
  card: { marginTop: spacing[4] },
  shelf: { marginTop: SHELF_SECTION_GAP },
});
