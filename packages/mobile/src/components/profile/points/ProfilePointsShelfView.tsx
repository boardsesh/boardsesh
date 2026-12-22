// "Points" on your own Profile (#8409), as drawn: props only, so the
// connected shelf and the stories both render it. The caption says who sees
// it: "Only you see this" on a private account, and "Shown on your profile"
// only once visitors can see your rung (`visibleToOthers`). Until other
// climbers' profiles draw it, a public account's shelf has no caption, since
// saying it is shown would not be true yet. A shelf that spaces itself
// (the `bare` rhythm), so drawing nothing leaves no gap. No placeholder while
// the first read runs: most climbers get null (the flag is off for them), and a
// placeholder that then vanishes would name a feature they don't have and pull
// the shelves below it up. Like Benchmarks and Playlists, it draws on its answer.

import type { ContributionStanding } from '@boardsesh/graphql/operations';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { ShelfHeader, SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP } from '../../ShelfHeader';
import { buildPointsShelfModel } from './points-shelf-model';
import { PointsShelfCompact } from './PointsShelfCompact';

export type ProfilePointsShelfViewProps = {
  /** Null or undefined draws nothing: the server flag is off, the read failed, or it has not answered yet. */
  standing: ContributionStanding | null | undefined;
  /** Your account is private: the caption reads "Only you see this". */
  isPrivate?: boolean;
  /**
   * Visitors can see your rung on your profile: a public account's caption reads
   * "Shown on your profile". Off until other climbers' profiles read it.
   */
  visibleToOthers?: boolean;
  onOpen: () => void;
};

export const ProfilePointsShelfView = memo(function ProfilePointsShelfView({
  standing,
  isPrivate = false,
  visibleToOthers = false,
  onOpen,
}: ProfilePointsShelfViewProps) {
  const { t, i18n } = useTranslation('contributions');
  const { t: tYou } = useTranslation('you');
  const locale = i18n.language;
  const model = useMemo(() => (standing ? buildPointsShelfModel(standing, t, locale) : null), [standing, t, locale]);
  const action = useMemo(
    () => ({ label: tYou('mobile.profileSummary.seeAll'), accessibilityLabel: t('shelf.seeAllA11y'), onPress: onOpen }),
    [tYou, t, onOpen],
  );
  if (!model) {
    return null;
  }
  let caption: string | undefined;
  if (isPrivate) {
    caption = t('shelf.captionPrivate');
  } else if (visibleToOthers) {
    caption = t('shelf.captionPublic');
  }
  return (
    <View style={styles.shelf} testID="profile-points-shelf">
      <ShelfHeader title={t('shelf.title')} caption={caption} action={action} />
      <View style={styles.body}>
        <PointsShelfCompact model={model} onOpen={onOpen} />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  shelf: { marginTop: SHELF_SECTION_GAP },
  body: { marginTop: SHELF_HEADER_CONTENT_GAP },
});
