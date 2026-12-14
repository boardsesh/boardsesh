import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import { TOP_SEND_ART } from './TopSendsShelf';

const WEEK_BARS = 12;
const BAR_HEIGHTS = [18, 30, 12, 36, 24, 40, 20, 28, 44, 16, 32, 26];

/**
 * The first open with nothing kept: the hero's shape (scope capsule, sentence, weekly bars, three
 * numbers) and the top of the first shelf, so the page does not jump when the summary lands.
 * Still, no shimmer: Reduce Motion has nothing to stop.
 */
export const ProfileSummarySkeleton = memo(function ProfileSummarySkeleton({
  topInset,
  nativeRootHeader,
}: {
  topInset: number;
  nativeRootHeader: boolean;
}) {
  const { t } = useTranslation('common');
  const { systemColors } = useTheme();
  const fill = { backgroundColor: systemColors.tertiaryFill };
  return (
    <ScrollView
      scrollEnabled={false}
      contentInsetAdjustmentBehavior={nativeRootHeader ? 'automatic' : 'never'}
      contentContainerStyle={{ paddingTop: topInset }}
      accessible
      accessibilityLabel={t('actions.loading')}
      accessibilityState={{ busy: true }}
      testID="profile-summary-skeleton"
    >
      <View style={styles.hero}>
        <View style={[styles.capsule, fill]} />
        <View style={[styles.line, styles.lineLong, fill]} />
        <View style={[styles.line, styles.lineShort, fill]} />
        <View style={styles.bars}>
          {BAR_HEIGHTS.slice(0, WEEK_BARS).map((height, index) => (
            <View key={index} style={[styles.bar, { height }, fill]} />
          ))}
        </View>
        <View style={styles.stats}>
          {[0, 1, 2].map((index) => (
            <View key={index} style={styles.stat}>
              <View style={[styles.statValue, fill]} />
              <View style={[styles.statLabel, fill]} />
            </View>
          ))}
        </View>
      </View>
      <View style={styles.shelf}>
        <View style={[styles.shelfTitle, fill]} />
        <View style={styles.cards}>
          <View style={[styles.card, fill]} />
          <View style={[styles.card, fill]} />
        </View>
      </View>
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  hero: { paddingHorizontal: spacing[4], paddingTop: spacing[2] },
  capsule: { width: 168, height: 34, borderRadius: borderRadius.full, marginVertical: 5 },
  line: { height: 26, borderRadius: borderRadius.sm, marginTop: spacing[2] },
  lineLong: { width: '86%' },
  lineShort: { width: '58%' },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[1], height: 48, marginTop: spacing[4] },
  bar: { flex: 1, borderRadius: 3 },
  stats: { flexDirection: 'row', marginTop: spacing[4], gap: spacing[3] },
  stat: { flex: 1, gap: spacing[1] },
  statValue: { width: 40, height: 26, borderRadius: borderRadius.sm },
  statLabel: { width: 64, height: 12, borderRadius: borderRadius.sm },
  shelf: { marginTop: SHELF_SECTION_GAP, paddingHorizontal: spacing[4] },
  shelfTitle: { width: 120, height: 22, borderRadius: borderRadius.sm },
  cards: { flexDirection: 'row', gap: spacing[3], marginTop: spacing[2] },
  card: { width: TOP_SEND_ART.width, height: TOP_SEND_ART.height, borderRadius: borderRadius.md },
});
