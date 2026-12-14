import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, cardCorners, spacing } from '../../../theme/tokens';

const BARS = [88, 64, 100, 52, 76, 40];

/**
 * A detail screen's first open with nothing kept: the caption line and a card with a headline and a
 * few bars, so the page does not jump when the summary lands. Still, no shimmer.
 */
export const ProfileDetailSkeleton = memo(function ProfileDetailSkeleton() {
  const { t } = useTranslation('common');
  const { systemColors, surfaces } = useTheme();
  const fill = { backgroundColor: systemColors.tertiaryFill };
  return (
    <ScrollView
      scrollEnabled={false}
      contentContainerStyle={styles.content}
      accessible
      accessibilityLabel={t('actions.loading')}
      accessibilityState={{ busy: true }}
      testID="profile-detail-skeleton"
    >
      <View style={[styles.caption, fill]} />
      <View style={[styles.card, { backgroundColor: surfaces.plain.card, borderColor: systemColors.separator }]}>
        <View style={[styles.line, styles.lineLong, fill]} />
        <View style={[styles.line, styles.lineShort, fill]} />
        {BARS.map((width, index) => (
          <View key={index} style={styles.row}>
            <View style={[styles.label, fill]} />
            <View style={[styles.bar, { width: `${width - 20}%` }, fill]} />
          </View>
        ))}
      </View>
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  content: { paddingTop: spacing[2] },
  caption: {
    width: 140,
    height: 14,
    borderRadius: borderRadius.sm,
    marginHorizontal: spacing[4],
    marginBottom: spacing[3],
  },
  card: { ...cardCorners, borderWidth: StyleSheet.hairlineWidth, marginHorizontal: spacing[4], padding: spacing[4] },
  line: { height: 22, borderRadius: borderRadius.sm, marginBottom: spacing[2] },
  lineLong: { width: '86%' },
  lineShort: { width: '58%' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginTop: spacing[3] },
  label: { width: 36, height: 14, borderRadius: borderRadius.sm },
  bar: { height: 14, borderRadius: borderRadius.sm },
});
