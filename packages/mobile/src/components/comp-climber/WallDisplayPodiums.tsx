import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompCategoryHeading, CompPodium as CompScreenPodium, CompPodiumPlace } from '@boardsesh/kiosk';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { entrantLabel, placeA11y, placeLabel } from './comp-climber-text';
import { CompPodium, type CompPodiumDivision } from './CompWatchRows';
import { shortGrade } from './wall-display-copy';

// Results on the wall display (#8971): a podium per division when a category
// finishes, with the next three under it, and the whole night once the comp
// is over, last category first.

/**
 * A kiosk podium in the shape the Comp screen's podium draws. Grades go short
 * ("V5"); the kiosk names no climb number, and nobody is "you" on a wall.
 */
export function podiumDivision(podium: CompScreenPodium): CompPodiumDivision {
  return {
    divisionUuid: podium.divisionUuid,
    name: podium.divisionName,
    podium: podium.top.map((place) => ({
      entrant: place.entrant,
      place: place.place,
      sharedPlace: place.sharedPlace,
      climbReached: null,
      gradeReached: shortGrade(place.gradeReached),
      isViewer: false,
    })),
  };
}

/** "4  Sam K.  V3": a place, the name, the grade reached. The name gives way before the grade. */
const PlaceLine = memo(function PlaceLine({ place }: { place: CompPodiumPlace }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const name = entrantLabel(place.entrant, t);
  const grade = shortGrade(place.gradeReached);
  const label = [placeA11y(place, t), name, grade ? t('climber.screen.reached', { grade }) : null]
    .filter(Boolean)
    .join(', ');
  return (
    <View style={styles.line} accessible accessibilityLabel={label}>
      <Text variant="headline" color={systemColors.secondaryLabel} style={styles.place}>
        {placeLabel(place, t) ?? ''}
      </Text>
      <Text variant="body" numberOfLines={1} style={styles.flex}>
        {name}
      </Text>
      {grade ? (
        <Text variant="body" numberOfLines={1} style={styles.grade} testID="wall-display-place-grade">
          {grade}
        </Text>
      ) : null}
    </View>
  );
});

/** One division's podium, then places four to six. */
export const WallDisplayPodium = memo(function WallDisplayPodium({
  categoryName,
  podium,
  width,
}: {
  categoryName: string;
  podium: CompScreenPodium;
  width: number;
}) {
  const division = useMemo(() => podiumDivision(podium), [podium]);
  return (
    <View style={{ width }}>
      <CompPodium categoryName={categoryName} division={division} />
      {podium.rest.length > 0 ? (
        <View style={styles.rest} testID={`wall-display-rest-${podium.divisionUuid}`}>
          {podium.rest.map((place) => (
            <PlaceLine key={place.entrant.entrantUuid} place={place} />
          ))}
        </View>
      ) : null}
    </View>
  );
});

/** One category of the night: its name and angle, then the top three of each division. */
export const WallDisplayResult = memo(function WallDisplayResult({
  category,
  podiums,
  width,
}: {
  category: CompCategoryHeading;
  podiums: CompScreenPodium[];
  width: number;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  return (
    <View
      style={[styles.result, { width, backgroundColor: systemColors.secondaryBackground }]}
      testID={`wall-display-result-${category.categoryUuid}`}
    >
      <Text variant="title2" accessibilityRole="header">
        {t('climber.categoryLine', { name: category.name, angle: category.angle })}
      </Text>
      {podiums.map((podium) => (
        <View key={podium.divisionUuid} style={styles.division}>
          <Text variant="headline" color={systemColors.secondaryLabel}>
            {podium.divisionName}
          </Text>
          {podium.top.map((place) => (
            <PlaceLine key={place.entrant.entrantUuid} place={place} />
          ))}
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'baseline', gap: spacing[3] },
  place: { width: 32 },
  flex: { flex: 1, minWidth: 0 },
  grade: { flexShrink: 0 },
  rest: { gap: spacing[1], paddingHorizontal: spacing[4], paddingTop: spacing[2] },
  result: { borderRadius: borderRadius.lg, padding: spacing[4], gap: spacing[3] },
  division: { gap: spacing[1] },
});
