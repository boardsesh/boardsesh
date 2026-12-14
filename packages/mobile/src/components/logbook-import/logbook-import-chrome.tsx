// The frame every page of the "Bring your logbook" route shares: the top bar
// (way out leading, the one main action trailing), the scrolling body, and the
// small pieces the pages repeat. Nothing is pinned to the bottom and no button
// follows the body text: secondary choices are rows.
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

export function LogbookImportPage({
  topBar,
  children,
  centred = false,
  testID,
}: {
  topBar: ReactNode;
  children: ReactNode;
  /** Centres short content vertically, as the "on their way" page does. */
  centred?: boolean;
  testID?: string;
}) {
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    // The same frame as the MoonBoard import route: Android draws a modal full screen.
    <View
      testID={testID}
      style={[styles.root, { backgroundColor: systemColors.groupedBackground, paddingTop: insets.top }]}
    >
      {topBar}
      <ScrollView
        style={styles.root}
        contentContainerStyle={[
          styles.content,
          centred ? styles.centred : null,
          { paddingBottom: Math.max(insets.bottom, spacing[4]) + spacing[4] },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
      >
        {children}
      </ScrollView>
    </View>
  );
}

/** A Settings-style glyph tile for an `ArtRow`'s regular slot. */
export function IconTile({ name }: { name: IconName }) {
  const { systemColors } = useTheme();
  return (
    <View style={[styles.tile, { backgroundColor: systemColors.tertiaryFill }]}>
      <Icon name={name} size={18} color={systemColors.accent} />
    </View>
  );
}

/** One footnote with a leading glyph: what we keep, and the compatibility line. */
export function TrustLine({
  icon,
  children,
  tone = 'secondary',
}: {
  icon: IconName;
  children: string;
  tone?: 'secondary' | 'error';
}) {
  const { systemColors } = useTheme();
  const color = tone === 'error' ? systemColors.error : systemColors.secondaryLabel;
  return (
    <View style={styles.trustLine} accessibilityRole={tone === 'error' ? 'alert' : undefined}>
      <View style={styles.trustIcon} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Icon name={icon} size={17} color={color} />
      </View>
      <Text variant="footnote" color={color} style={styles.trustText}>
        {children}
      </Text>
    </View>
  );
}

/** A grouped list's footnote, in from the card's edge like the rows' text. */
export function ListFootnote({ children }: { children: string }) {
  const { systemColors } = useTheme();
  return (
    <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.footnote}>
      {children}
    </Text>
  );
}

export const logbookImportStyles = StyleSheet.create({
  /** Pulls an InsetGroupedList back out to the 16pt gutter from the page's 20pt. */
  list: {
    marginHorizontal: -spacing[1],
    gap: spacing[2],
  },
  header: {
    gap: spacing[2],
    paddingHorizontal: spacing[1],
  },
  centredHeader: {
    alignItems: 'center',
    gap: spacing[3],
    paddingTop: spacing[2],
    paddingBottom: spacing[2],
  },
  centredText: {
    textAlign: 'center',
  },
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing[5],
    paddingTop: spacing[4],
    gap: spacing[4],
  },
  centred: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  tile: {
    width: 36,
    height: 36,
    borderRadius: 9,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  trustLine: {
    flexDirection: 'row',
    gap: spacing[3],
    alignItems: 'flex-start',
  },
  trustIcon: {
    width: 20,
    alignItems: 'center',
    paddingTop: 1,
  },
  trustText: {
    flex: 1,
  },
  footnote: {
    paddingHorizontal: spacing[4],
  },
});
