// "Points" on your own Profile (#8409), as drawn: props only, so the
// connected shelf and the stories both render it. The caption says who sees
// it: "Only you see this" on a private account, and "Shown on your profile"
// only once visitors can see your rung (`visibleToOthers`). Until other
// climbers' profiles draw it, a public account's shelf has no caption, since
// saying it is shown would not be true yet. A shelf that spaces itself
// (the `bare` rhythm), so drawing nothing leaves no gap. While the first read
// runs it draws a still placeholder of the row's height at the current text
// size only when `loading`, which the connected shelf sets only for a climber
// whose last answer had points: most climbers get null (the flag is off for
// them), and a placeholder that then vanished would name a feature they don't
// have and pull the shelves below it up.

import type { ContributionStanding } from '@boardsesh/graphql/operations';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { cardCorners, spacing } from '../../../theme/tokens';
import { ShelfHeader, SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP } from '../../ShelfHeader';
import { buildPointsShelfModel } from './points-shelf-model';
import { PointsShelfCompact, pointsRungRowHeight } from './PointsShelfCompact';

export type ProfilePointsShelfViewProps = {
  /** Null or undefined draws nothing unless `loading`: the server flag is off, the read failed, or no answer yet. */
  standing: ContributionStanding | null | undefined;
  /** The first read is on its way for a climber whose last answer had points: a still placeholder holds the place. */
  loading?: boolean;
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
  loading = false,
  isPrivate = false,
  visibleToOthers = false,
  onOpen,
}: ProfilePointsShelfViewProps) {
  const { t, i18n } = useTranslation('contributions');
  const { t: tYou } = useTranslation('you');
  const { t: tCommon } = useTranslation('common');
  const { systemColors, textStyles } = useTheme();
  const { fontScale } = useWindowDimensions();
  const locale = i18n.language;
  const model = useMemo(() => (standing ? buildPointsShelfModel(standing, t, locale) : null), [standing, t, locale]);
  const action = useMemo(
    () => ({ label: tYou('mobile.profileSummary.seeAll'), accessibilityLabel: t('shelf.seeAllA11y'), onPress: onOpen }),
    [tYou, t, onOpen],
  );
  // As tall as the row it stands in for at this text size, so the answer does
  // not move the shelves below it.
  const placeholderHeight = pointsRungRowHeight(textStyles, fontScale, Platform.OS);
  const placeholderStyle = useMemo(
    () => [styles.placeholder, { height: placeholderHeight, backgroundColor: systemColors.tertiaryFill }],
    [placeholderHeight, systemColors.tertiaryFill],
  );
  if (!model && !loading) {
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
        {model ? (
          <PointsShelfCompact model={model} onOpen={onOpen} />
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
