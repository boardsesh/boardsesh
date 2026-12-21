import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompViewerCategory, CompViewerDivision, CompViewerRow } from '../../lib/comps/comp-viewer-types';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { CompCategoryStatusPill } from '../comp-setup/CompStatusPill';
import { CompLives } from './CompLives';
import { entrantLabel, formatCompDay, placeA11y, placeLabel, reachedLabel } from './comp-climber-text';

// The Comp screen's list rows (epic #8916, slice 7). Each is memoised and
// reads only its own item, so a new snapshot re-renders the rows that changed.

export const CompSectionHeading = memo(function CompSectionHeading({ title }: { title: string }) {
  return (
    <Text variant="title3" accessibilityRole="header" style={styles.heading}>
      {title}
    </Text>
  );
});

export const CompDivisionHeading = memo(function CompDivisionHeading({
  name,
  stillIn,
  joinsAtClimb,
}: {
  name: string;
  stillIn: number | null;
  joinsAtClimb: number | null;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  let detail: string | null = null;
  if (joinsAtClimb !== null) {
    detail = t('climber.screen.joinsAt', { position: joinsAtClimb });
  } else if (stillIn !== null) {
    detail = t('climber.screen.stillIn', { count: stillIn });
  }
  return (
    <View style={styles.division}>
      <Text variant="headline" accessibilityRole="header">
        {name}
      </Text>
      {detail ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
});

export const CompStandingRow = memo(function CompStandingRow({
  row,
  showLives,
}: {
  row: CompViewerRow;
  showLives: boolean;
}) {
  const { t } = useTranslation('comps');
  const { systemColors, brandColors } = useTheme();
  const place = placeLabel(row, t);
  const name = entrantLabel(row.entrant, t);
  const reached = reachedLabel(row, t);
  const status = t(`climber.status.${row.status}`);
  const spoken = [placeA11y(row, t), name, status, reached].filter(Boolean).join(', ');
  const out = row.status === 'out' || row.status === 'no_show';
  return (
    <View
      style={[styles.row, row.onMat && { backgroundColor: systemColors.secondaryBackground }]}
      accessible
      accessibilityLabel={spoken}
      testID={`comp-standing-${row.entrant.entrantUuid}`}
    >
      <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.place}>
        {place ?? ''}
      </Text>
      <View style={styles.rowText}>
        <Text
          variant="body"
          emphasized={row.isViewer}
          color={out ? systemColors.secondaryLabel : systemColors.label}
          numberOfLines={1}
        >
          {name}
        </Text>
        <Text variant="footnote" color={row.onMat ? brandColors.primary : systemColors.secondaryLabel}>
          {[row.onMat ? t('climber.screen.upNow') : status, reached].filter(Boolean).join(' · ')}
        </Text>
      </View>
      {showLives && !out ? <CompLives lives={row.lives} /> : null}
    </View>
  );
});

const PODIUM_HEIGHTS = { first: 96, second: 80, third: 68 } as const;

function podiumHeight(row: CompViewerRow, first: CompViewerRow | undefined, second: CompViewerRow | undefined): number {
  if (row === first) {
    return PODIUM_HEIGHTS.first;
  }
  return row === second ? PODIUM_HEIGHTS.second : PODIUM_HEIGHTS.third;
}

/** A division's podium: up to three columns, first place in the middle and tallest. */
export const CompPodium = memo(function CompPodium({
  categoryName,
  division,
}: {
  categoryName: string;
  division: CompViewerDivision;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  // Second, first, third: the podium's shape. Shared places keep the server's order.
  const [first, second, third] = division.podium;
  const columns = [second, first, third].filter((row): row is CompViewerRow => row !== undefined);
  return (
    <View style={styles.podiumBlock} testID={`comp-podium-${division.divisionUuid}`}>
      <Text variant="headline" accessibilityRole="header">
        {t('climber.podiumTitle', { category: categoryName, division: division.name })}
      </Text>
      <View style={styles.podium}>
        {columns.map((row) => (
          <View
            key={row.entrant.entrantUuid}
            style={[
              styles.podiumColumn,
              { height: podiumHeight(row, first, second), backgroundColor: systemColors.secondaryBackground },
            ]}
            accessible
            accessibilityLabel={[placeA11y(row, t), entrantLabel(row.entrant, t), reachedLabel(row, t)]
              .filter(Boolean)
              .join(', ')}
          >
            <Text variant="title2">{placeLabel(row, t) ?? ''}</Text>
            <Text variant="subheadline" numberOfLines={1} emphasized={row.isViewer}>
              {entrantLabel(row.entrant, t)}
            </Text>
            <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1}>
              {reachedLabel(row, t) ?? ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
});

export const CompScheduleRow = memo(function CompScheduleRow({
  category,
  isFocus,
}: {
  category: CompViewerCategory;
  isFocus: boolean;
}) {
  const { t, i18n } = useTranslation('comps');
  const { systemColors } = useTheme();
  const when = formatCompDay(category.startAt, i18n.language);
  return (
    <View style={styles.schedule}>
      <View style={styles.rowText}>
        <Text variant="body" emphasized={isFocus}>
          {t('climber.categoryLine', { name: category.name, angle: category.angle })}
        </Text>
        {when ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {when}
          </Text>
        ) : null}
      </View>
      <CompCategoryStatusPill status={category.status} />
    </View>
  );
});

export const CompNote = memo(function CompNote({ text }: { text: string }) {
  const { systemColors } = useTheme();
  return (
    <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.note}>
      {text}
    </Text>
  );
});

const styles = StyleSheet.create({
  heading: { paddingHorizontal: spacing[4], paddingTop: spacing[6], paddingBottom: spacing[2] },
  division: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[1], gap: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    marginHorizontal: spacing[2],
    borderRadius: borderRadius.md,
  },
  place: { width: 32, textAlign: 'center' },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  podiumBlock: { paddingHorizontal: spacing[4], paddingVertical: spacing[2], gap: spacing[2] },
  podium: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[2] },
  podiumColumn: {
    flex: 1,
    minWidth: 0,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'flex-end',
    padding: spacing[2],
    gap: 2,
  },
  schedule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  note: { paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
});
