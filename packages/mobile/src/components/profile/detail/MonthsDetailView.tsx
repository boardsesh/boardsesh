import type { ProfileMonthEntry, ProfileSummary } from '@boardsesh/profile-stats';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo, useCallback, useMemo } from 'react';
import { RefreshControl, StyleSheet, View, type ColorValue } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, cardCorners, spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { barShare } from '../bar-scale';
import { ProfileCard } from '../ProfileCard';
import { useProfileFormat } from '../use-profile-format';
import { monthRows, type MonthRow } from './detail-lists';
import { ScopeCaption } from './ScopeCaption';

export type MonthsDetailViewProps = {
  summary: ProfileSummary;
  /**
   * Tapping a logged month opens its Logbook; an empty month has nothing to open.
   * Leave out where there is no Logbook to open (someone else's profile).
   */
  onOpenMonth?: (month: string) => void;
  bottomInset: number;
  refreshing?: boolean;
  onRefresh?: () => void;
};

const BAR_HEIGHT = 10;
const BAR_MIN_SHARE = 0.04;

type RowProps = { row: MonthRow; maxSends: number; maxDays: number; onOpen?: (month: string) => void };

const MonthRowView = memo(function MonthRowView({ row, maxSends, maxDays, onOpen }: RowProps) {
  const { surfaces, systemColors } = useTheme();
  const { t, count, monthWithYear } = useProfileFormat();
  const handlePress = useCallback(() => onOpen?.(row.month), [onOpen, row.month]);
  const title = monthWithYear(row.month);
  const logged = row.sends !== null && row.days !== null;
  // A month with nothing logged has no logbook page to open.
  const open = logged ? onOpen : undefined;
  const label = logged
    ? t('mobile.profileSummary.months.rowA11y', {
        month: title,
        sends: count('sends', row.sends ?? 0),
        days: count('days', row.days ?? 0),
      })
    : t('mobile.profileSummary.months.emptyA11y', { month: title });
  const body = (
    <View style={styles.rowInner}>
      <View style={styles.rowText}>
        <Text variant="subheadline" emphasized>
          {title}
        </Text>
        {logged ? (
          <>
            <MeasureLine
              share={barShare(row.sends ?? 0, maxSends, BAR_MIN_SHARE)}
              text={count('sends', row.sends ?? 0)}
              fill={systemColors.accent}
            />
            <MeasureLine
              share={barShare(row.days ?? 0, maxDays, BAR_MIN_SHARE)}
              text={count('days', row.days ?? 0)}
              fill={systemColors.secondaryLabel}
            />
          </>
        ) : (
          <Text variant="footnote" tone="secondary">
            {t('mobile.profileSummary.months.emptyRow')}
          </Text>
        )}
      </View>
      {open ? <Icon name="chevron.right" size={14} color={systemColors.tertiaryLabel} /> : null}
    </View>
  );
  const cardStyle = [styles.row, { backgroundColor: surfaces.plain.card, borderColor: systemColors.separator }];
  if (!open) {
    return (
      <View style={cardStyle} accessible accessibilityLabel={label}>
        {body}
      </View>
    );
  }
  return (
    <PressableSurface onPress={handlePress} feedback="opacity" accessibilityLabel={label} style={cardStyle}>
      {body}
    </PressableSurface>
  );
});

/** A bar and its number: the number says it, the bar repeats it. */
function MeasureLine({ share, text, fill }: { share: number; text: string; fill: ColorValue }) {
  return (
    <View style={styles.measure}>
      <View style={styles.measureTrack}>
        <View style={[styles.measureBar, { width: `${share * 100}%`, backgroundColor: fill }]} />
      </View>
      <Text variant="footnote" tone="secondary" numeric style={styles.measureText}>
        {text}
      </Text>
    </View>
  );
}

const keyOfRow = (row: MonthRow) => row.month;

/**
 * Every month from the first logged to the last, newest first: sends and climbing days as a labelled
 * bar each. A month with nothing logged between two that have ticks is an empty row, so a gap reads as
 * a gap. The strip on the Profile ends where its scope does; this list keeps going.
 */
export const MonthsDetailView = memo(function MonthsDetailView({
  summary,
  onOpenMonth,
  bottomInset,
  refreshing = false,
  onRefresh,
}: MonthsDetailViewProps) {
  const { brandColors } = useTheme();
  const { t, monthWithYear, count } = useProfileFormat();
  const { monthSeries, scope, focusMonth } = summary;
  const rows = useMemo(() => monthRows(monthSeries, focusMonth), [monthSeries, focusMonth]);
  const maxSends = useMemo(() => monthSeries.reduce((best, entry) => Math.max(best, entry.sends), 0), [monthSeries]);
  const maxDays = useMemo(
    () => monthSeries.reduce((best, entry) => Math.max(best, entry.climbingDays.length), 0),
    [monthSeries],
  );
  // Ties go to the later month, as on the card.
  const busiest = useMemo(
    () =>
      monthSeries.reduce<ProfileMonthEntry | null>(
        (best, entry) => (!best || entry.sends >= best.sends ? entry : best),
        null,
      ),
    [monthSeries],
  );
  const headline = busiest
    ? t('mobile.profileSummary.months.headline', {
        month: monthWithYear(busiest.month),
        sends: count('sends', busiest.sends),
      })
    : '';
  const subline = t('mobile.profileSummary.months.detailSubline');
  const header = useMemo(
    () => (
      <View style={styles.header}>
        <ScopeCaption scope={scope} />
        <ProfileCard headline={headline} subline={subline} summaryAccessibilityLabel={`${headline}. ${subline}`} />
      </View>
    ),
    [scope, headline, subline],
  );
  const renderItem = useCallback<ListRenderItem<MonthRow>>(
    ({ item }) => <MonthRowView row={item} maxSends={maxSends} maxDays={maxDays} onOpen={onOpenMonth} />,
    [maxSends, maxDays, onOpenMonth],
  );
  if (!busiest) {
    return null;
  }
  return (
    <FlashList
      data={rows}
      renderItem={renderItem}
      keyExtractor={keyOfRow}
      ListHeaderComponent={header}
      contentContainerStyle={{ paddingTop: spacing[2], paddingBottom: bottomInset + spacing[8] }}
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={brandColors.primary} />
        ) : undefined
      }
    />
  );
});

const styles = StyleSheet.create({
  header: { marginBottom: spacing[2] },
  row: {
    ...cardCorners,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: spacing[4],
    marginTop: spacing[2],
    padding: spacing[4],
  },
  rowInner: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  rowText: { flex: 1, gap: spacing[1] },
  measure: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  measureTrack: { flex: 1 },
  measureBar: { height: BAR_HEIGHT, borderRadius: borderRadius.sm },
  measureText: { minWidth: 72, textAlign: 'right' },
});
