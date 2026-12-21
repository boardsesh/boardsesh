import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompField, CompFieldColumn, CompFieldRow, CompOutRow } from '@boardsesh/kiosk';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { CompLives } from '../comp-setup/CompLives';
import { entrantLabel, placeA11y, placeLabel } from './comp-climber-text';
import { shortGrade } from './wall-display-copy';

// The field on the wall display (#8971): who is still in per division, with
// their lives, who is on the mat, and the OUT stack under each. The kiosk
// model picks which rows show and when four or fewer climbers make it a
// final; this only lays them out for the iPad.

const MARKER_SIZE = 18;

/**
 * The columns the field shows. In a final, a division with nobody climbing
 * and nobody out has nothing to say.
 */
export function shownFieldColumns(field: CompField): CompFieldColumn[] {
  if (field.layout !== 'final') {
    return field.columns;
  }
  return field.columns.filter(
    (column) => column.rows.length > 0 || column.joinsAtClimb !== null || column.out.length > 0,
  );
}

/** On the mat or through, as a shape beside the name: never colour alone. */
function RowMarker({ row }: { row: CompFieldRow }) {
  const { brandColors, systemColors } = useTheme();
  if (row.onMat) {
    return <Icon name="chevron.right" size={MARKER_SIZE} color={brandColors.primary} />;
  }
  if (row.through) {
    return <Icon name="confirm" size={MARKER_SIZE} color={systemColors.secondaryLabel} />;
  }
  return <View style={styles.marker} />;
}

const FieldRow = memo(function FieldRow({ row, final }: { row: CompFieldRow; final: boolean }) {
  const { t } = useTranslation('comps');
  const { brandColors, systemColors } = useTheme();
  const name = entrantLabel(row.entrant, t);
  const label = [
    row.onMat ? t('climber.wall.onMat') : null,
    row.through ? t('climber.wall.through') : null,
    name,
    t('climber.livesA11y', { left: row.lives.left, total: row.lives.total }),
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <View style={styles.row} accessible accessibilityLabel={label}>
      <RowMarker row={row} />
      <Text
        variant={final ? 'title1' : 'title3'}
        numberOfLines={1}
        style={styles.flex}
        color={row.onMat ? brandColors.primary : systemColors.label}
        emphasized={row.onMat}
        testID={row.onMat ? 'wall-display-on-mat' : undefined}
      >
        {name}
      </Text>
      <CompLives lives={row.lives} size={final ? 20 : 14} />
    </View>
  );
});

const OutEntry = memo(function OutEntry({ row }: { row: CompOutRow }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const name = entrantLabel(row.entrant, t);
  const grade = shortGrade(row.gradeReached);
  const label = [placeA11y(row, t), name, grade ? t('climber.screen.reached', { grade }) : null]
    .filter(Boolean)
    .join(', ');
  return (
    <View style={styles.row} accessible accessibilityLabel={label}>
      <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.place}>
        {placeLabel(row, t) ?? ''}
      </Text>
      <Text variant="subheadline" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.flex}>
        {name}
      </Text>
      {grade ? (
        // The name gives way; the grade keeps its width, so it is never "V…".
        <Text
          variant="subheadline"
          color={systemColors.secondaryLabel}
          numberOfLines={1}
          style={styles.grade}
          testID="wall-display-out-grade"
        >
          {grade}
        </Text>
      ) : null}
    </View>
  );
});

function OutStack({ column }: { column: CompFieldColumn }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  if (column.out.length === 0) {
    return null;
  }
  return (
    <View style={styles.out} testID={`wall-display-out-${column.divisionUuid}`}>
      <View style={styles.outHeading}>
        <Text variant="footnote" color={systemColors.secondaryLabel} accessibilityRole="header">
          {t('climber.wall.out')}
        </Text>
        {column.hiddenOutCount > 0 ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {t('climber.wall.more', { number: column.hiddenOutCount })}
          </Text>
        ) : null}
      </View>
      {column.out.map((row) => (
        <OutEntry key={row.entrant.entrantUuid} row={row} />
      ))}
    </View>
  );
}

const FieldColumn = memo(function FieldColumn({
  column,
  width,
  final,
}: {
  column: CompFieldColumn;
  width: number;
  final: boolean;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  return (
    <View
      style={[styles.column, { width, backgroundColor: systemColors.secondaryBackground }]}
      testID={`wall-display-division-${column.divisionUuid}`}
    >
      <Text variant="title3" accessibilityRole="header">
        {column.divisionName}
      </Text>
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {column.joinsAtClimb !== null
          ? t('climber.screen.joinsAt', { position: column.joinsAtClimb })
          : t('climber.screen.stillIn', { count: column.stillInCount })}
      </Text>
      {column.rows.map((row) => (
        <FieldRow key={row.entrant.entrantUuid} row={row} final={final} />
      ))}
      {column.hiddenRowCount > 0 ? (
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {t('climber.wall.more', { number: column.hiddenRowCount })}
        </Text>
      ) : null}
      <OutStack column={column} />
    </View>
  );
});

/** One column per division, as wide as the layout gives them. A final draws the names a size up. */
export const WallDisplayField = memo(function WallDisplayField({
  field,
  columnWidth,
}: {
  field: CompField;
  columnWidth: number;
}) {
  const final = field.layout === 'final';
  return (
    <>
      {shownFieldColumns(field).map((column) => (
        <FieldColumn key={column.divisionUuid} column={column} width={columnWidth} final={final} />
      ))}
    </>
  );
});

const styles = StyleSheet.create({
  column: { borderRadius: borderRadius.lg, padding: spacing[4], gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  marker: { width: MARKER_SIZE },
  place: { width: 32 },
  grade: { flexShrink: 0 },
  flex: { flex: 1, minWidth: 0 },
  out: { gap: spacing[1], marginTop: spacing[2] },
  outHeading: { flexDirection: 'row', justifyContent: 'space-between' },
});
