// "Points" on another climber's profile (#8409, profile-integration.md
// section 3), as drawn: props only. One row, their rung leading and their
// points trailing, that opens the compare sheet. No caption and no See all:
// their history is private. No gauge and no "to next": that is the owner's
// goal, and to a visitor it reads as a judgement. A shelf that spaces itself
// (the `bare` rhythm), so drawing nothing leaves no gap. From the hero's
// stacking text size the rung sits over the points, so neither breaks mid-word.

import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { useTheme } from '../../../providers/theme-provider';
import { hidesNavigationChevron, NavigationChevron } from '../../NavigationChevron';
import { InsetGroupedList, insetGroupedRowStyles } from '../../InsetGroupedList';
import { PressableSurface } from '../../PressableSurface';
import { ShelfHeader, SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP } from '../../ShelfHeader';
import { Text } from '../../Text';
import { heroStatsStack } from '../hero-layout';
import { buildPublicPointsShelfModel, type PublicContributionStanding } from './public-points-model';

export type PublicPointsShelfProps = {
  /** Null, undefined or a rung under 1 draws nothing. */
  standing: PublicContributionStanding | null | undefined;
  /** Opens the compare sheet. */
  onOpen: () => void;
};

export const PublicPointsShelf = memo(function PublicPointsShelf({ standing, onOpen }: PublicPointsShelfProps) {
  const { variant } = useTheme();
  const { t, i18n } = useTranslation('contributions');
  const locale = i18n.language;
  const model = useMemo(() => buildPublicPointsShelfModel(standing, t, locale), [standing, t, locale]);
  const stacked = heroStatsStack(useWindowDimensions().fontScale);
  if (!model) {
    return null;
  }
  return (
    <View style={styles.shelf} testID="public-points-shelf">
      <ShelfHeader title={t('shelf.title')} />
      <View style={styles.list}>
        <InsetGroupedList separatorInset="gutter">
          <PressableSurface
            feedback={hidesNavigationChevron(variant) ? 'opacity' : 'none'}
            onPress={onOpen}
            accessibilityRole="button"
            accessibilityLabel={model.accessibilityLabel}
            style={insetGroupedRowStyles.row}
            testID="public-points-row"
          >
            {stacked ? (
              <View style={insetGroupedRowStyles.text} testID="public-points-stack">
                <Text variant="headline">{model.title}</Text>
                <Text variant="body" numeric>
                  {model.points}
                </Text>
              </View>
            ) : (
              <>
                <View style={styles.title}>
                  <Text variant="headline">{model.title}</Text>
                </View>
                <Text variant="body" numeric style={styles.points}>
                  {model.points}
                </Text>
              </>
            )}
            <NavigationChevron />
          </PressableSurface>
        </InsetGroupedList>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  shelf: { marginTop: SHELF_SECTION_GAP },
  list: { marginTop: SHELF_HEADER_CONTENT_GAP, marginHorizontal: spacing[4] },
  // Side by side, the rung keeps its own width and the points take what is left,
  // so a long count wraps instead of crushing "Rung 6" or pushing the chevron out.
  title: { flexGrow: 1, flexShrink: 0 },
  points: { flexShrink: 1, textAlign: 'right' },
});
