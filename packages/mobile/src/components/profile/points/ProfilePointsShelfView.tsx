// "Your points" on your own Profile (#8409), as drawn: props only, so the
// connected shelf and the stories both render it. A shelf that spaces itself
// (the `bare` rhythm), so drawing nothing leaves no gap.

import type { ContributionHistoryGroup, ContributionStanding } from '@boardsesh/graphql/operations';
import { memo, useMemo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { cardCorners, spacing } from '../../../theme/tokens';
import { ShelfHeader, SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP } from '../../ShelfHeader';
import { buildPointsShelfModel, POINTS_SHELF_RECENT_ROWS } from './points-shelf-model';
import { POINTS_RUNG_ROW_HEIGHT, PointsShelfCompact, type PointsShelfLookProps } from './PointsShelfCompact';
import { POINTS_FIGURES_ROW_HEIGHT, PointsShelfFigures } from './PointsShelfFigures';
import { PointsShelfRecent } from './PointsShelfRecent';

/**
 * How the shelf reads. `compact` (A) ships; `recent` (B) and `figures` (C) are
 * TEMPORARY, for the shot round, picked only from stories
 * (TEMP_POINTS_SHELF_LOOK_OPTIONS): delete the two that lose.
 */
export type PointsShelfLook = 'compact' | 'recent' | 'figures';

const LOOKS: Record<PointsShelfLook, ComponentType<PointsShelfLookProps>> = {
  compact: PointsShelfCompact,
  recent: PointsShelfRecent,
  figures: PointsShelfFigures,
};

/** A history row's height with its art, for the `recent` look's placeholder. */
const HISTORY_ROW_HEIGHT = 64;
const PLACEHOLDER_HEIGHT: Record<PointsShelfLook, number> = {
  compact: POINTS_RUNG_ROW_HEIGHT,
  recent: POINTS_RUNG_ROW_HEIGHT + HISTORY_ROW_HEIGHT * POINTS_SHELF_RECENT_ROWS,
  figures: POINTS_FIGURES_ROW_HEIGHT,
};

export type ProfilePointsShelfViewProps = {
  look?: PointsShelfLook;
  /** Null or undefined draws nothing unless `loading`: the server flag is off, or the read failed. */
  standing: ContributionStanding | null | undefined;
  /** The first read is on its way: a still placeholder holds the shelf's place. */
  loading: boolean;
  /** The first history page, for the `recent` look. */
  recentGroups?: readonly ContributionHistoryGroup[];
  onOpen: () => void;
};

const NO_GROUPS: readonly ContributionHistoryGroup[] = [];

export const ProfilePointsShelfView = memo(function ProfilePointsShelfView({
  look = 'compact',
  standing,
  loading,
  recentGroups = NO_GROUPS,
  onOpen,
}: ProfilePointsShelfViewProps) {
  const { t, i18n } = useTranslation('contributions');
  const { t: tYou } = useTranslation('you');
  const { t: tCommon } = useTranslation('common');
  const { systemColors } = useTheme();
  const locale = i18n.language;
  const model = useMemo(
    () => (standing ? buildPointsShelfModel(standing, recentGroups, t, locale) : null),
    [standing, recentGroups, t, locale],
  );
  const action = useMemo(
    () => ({ label: tYou('mobile.profileSummary.seeAll'), accessibilityLabel: t('shelf.seeAllA11y'), onPress: onOpen }),
    [tYou, t, onOpen],
  );
  const placeholderStyle = useMemo(
    () => [styles.placeholder, { height: PLACEHOLDER_HEIGHT[look], backgroundColor: systemColors.tertiaryFill }],
    [look, systemColors.tertiaryFill],
  );
  if (!model && !loading) {
    return null;
  }
  const Look = LOOKS[look];
  return (
    <View style={styles.shelf} testID="profile-points-shelf">
      <ShelfHeader title={t('screen.title')} action={action} />
      <View style={styles.body}>
        {model ? (
          <Look model={model} onOpen={onOpen} />
        ) : (
          // Still, no shimmer: Reduce Motion has nothing to stop.
          <View
            style={placeholderStyle}
            accessible
            accessibilityLabel={tCommon('actions.loading')}
            accessibilityState={{ busy: true }}
            testID="profile-points-placeholder"
          />
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  shelf: { marginTop: SHELF_SECTION_GAP },
  body: { marginTop: SHELF_HEADER_CONTENT_GAP },
  placeholder: {
    marginHorizontal: spacing[4],
    borderRadius: cardCorners.borderRadius,
    borderCurve: cardCorners.borderCurve,
  },
});
