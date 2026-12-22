// "Points" on another climber's profile (#8409, profile-integration.md
// section 3), as drawn: props only. One row, their rung leading and their
// points trailing, that opens the compare sheet. No caption and no See all:
// their history is private. No gauge and no "to next": that is the owner's
// goal, and to a visitor it reads as a judgement. A shelf that spaces itself
// (the `bare` rhythm), so drawing nothing leaves no gap.

import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../../InsetGroupedList';
import { PressableSurface } from '../../PressableSurface';
import { ShelfHeader, SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP } from '../../ShelfHeader';
import { Text } from '../../Text';
import {
  buildPublicPointsShelfModel,
  type PublicContributionStanding,
  type PublicPointsShelfDetail,
} from './public-points-model';

export type PublicPointsShelfProps = {
  /** Null, undefined or a rung under 1 draws nothing. */
  standing: PublicContributionStanding | null | undefined;
  /** TEMPORARY (D2): `lifetime` ships unless Marco picks `lifetimeAndMonth`. */
  detail?: PublicPointsShelfDetail;
  /** This month's points, for `lifetimeAndMonth` only. */
  pointsThisMonth?: number | null;
  /** Opens the compare sheet. */
  onOpen: () => void;
};

export const PublicPointsShelf = memo(function PublicPointsShelf({
  standing,
  detail = 'lifetime',
  pointsThisMonth = null,
  onOpen,
}: PublicPointsShelfProps) {
  const { t, i18n } = useTranslation('contributions');
  const { systemColors } = useTheme();
  const locale = i18n.language;
  const model = useMemo(
    () => buildPublicPointsShelfModel(standing, { detail, pointsThisMonth }, t, locale),
    [standing, detail, pointsThisMonth, t, locale],
  );
  if (!model) {
    return null;
  }
  return (
    <View style={styles.shelf} testID="public-points-shelf">
      <ShelfHeader title={t('shelf.title')} />
      <View style={styles.list}>
        <InsetGroupedList separatorInset="gutter">
          <PressableSurface
            feedback="none"
            onPress={onOpen}
            accessibilityRole="button"
            accessibilityLabel={model.accessibilityLabel}
            style={insetGroupedRowStyles.row}
            testID="public-points-row"
          >
            <View style={insetGroupedRowStyles.text}>
              <Text variant="headline">{model.title}</Text>
              {model.month ? (
                <Text variant="subheadline" tone="secondary">
                  {model.month}
                </Text>
              ) : null}
            </View>
            <Text variant="body" numeric style={styles.points}>
              {model.points}
            </Text>
            <Icon name="chevron.right" size={16} color={systemColors.tertiaryLabel} />
          </PressableSurface>
        </InsetGroupedList>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  shelf: { marginTop: SHELF_SECTION_GAP },
  list: { marginTop: SHELF_HEADER_CONTENT_GAP, marginHorizontal: spacing[4] },
  // Wraps at the largest text sizes instead of pushing the chevron out.
  points: { flexShrink: 1, textAlign: 'right' },
});
