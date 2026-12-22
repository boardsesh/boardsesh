// "Your points" on your own Profile (#8409), as drawn: props only, so the
// connected shelf and the stories both render it. A shelf that spaces itself
// (the `bare` rhythm), so drawing nothing leaves no gap. No placeholder while
// the first read runs: most climbers get null (the flag is off for them), and a
// placeholder that then vanishes would name a feature they don't have and pull
// the shelves below it up. Like Benchmarks and Playlists, it draws on its answer.

import type { ContributionHistoryGroup, ContributionStanding } from '@boardsesh/graphql/operations';
import { memo, useMemo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { ShelfHeader, SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP } from '../../ShelfHeader';
import { buildPointsShelfModel } from './points-shelf-model';
import { PointsShelfCompact, type PointsShelfLookProps } from './PointsShelfCompact';
import { PointsShelfFigures } from './PointsShelfFigures';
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

export type ProfilePointsShelfViewProps = {
  look?: PointsShelfLook;
  /** Null or undefined draws nothing: the server flag is off, the read failed, or it has not answered yet. */
  standing: ContributionStanding | null | undefined;
  /** The first history page, for the `recent` look. */
  recentGroups?: readonly ContributionHistoryGroup[];
  onOpen: () => void;
};

const NO_GROUPS: readonly ContributionHistoryGroup[] = [];

export const ProfilePointsShelfView = memo(function ProfilePointsShelfView({
  look = 'compact',
  standing,
  recentGroups = NO_GROUPS,
  onOpen,
}: ProfilePointsShelfViewProps) {
  const { t, i18n } = useTranslation('contributions');
  const { t: tYou } = useTranslation('you');
  const locale = i18n.language;
  const model = useMemo(
    () => (standing ? buildPointsShelfModel(standing, recentGroups, t, locale) : null),
    [standing, recentGroups, t, locale],
  );
  const action = useMemo(
    () => ({ label: tYou('mobile.profileSummary.seeAll'), accessibilityLabel: t('shelf.seeAllA11y'), onPress: onOpen }),
    [tYou, t, onOpen],
  );
  if (!model) {
    return null;
  }
  const Look = LOOKS[look];
  return (
    <View style={styles.shelf} testID="profile-points-shelf">
      <ShelfHeader title={t('screen.title')} action={action} />
      <View style={styles.body}>
        <Look model={model} onOpen={onOpen} />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  shelf: { marginTop: SHELF_SECTION_GAP },
  body: { marginTop: SHELF_HEADER_CONTENT_GAP },
});
