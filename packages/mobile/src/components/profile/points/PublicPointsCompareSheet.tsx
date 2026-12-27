// The Points sheet on another climber's profile (#8409, profile-integration.md
// section 3): their rung, their points from every board, then their row and
// yours side by side, then How points work. No "behind" or "catch up" copy:
// the two numbers side by side are the game. Read-only, so Done sits trailing
// in the top bar and the body has no buttons; your own row is a list row that
// opens Your points. From the hero's stacking text size each row puts name,
// rung and points in one column, so no word breaks mid-word.

import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { ART_SLOTS } from '../../art-slot';
import { Avatar } from '../../Avatar';
import { HowPointsWorkBody } from '../../contributions/HowPointsWorkBody';
import { useTheme } from '../../../providers/theme-provider';
import { hidesNavigationChevron, NavigationChevron } from '../../NavigationChevron';
import { InsetGroupedList, insetGroupedRowStyles } from '../../InsetGroupedList';
import { ModalSheet } from '../../ModalSheet';
import { PressableSurface } from '../../PressableSurface';
import { SheetTopBar } from '../../SheetTopBar';
import { MEDIUM_LARGE_SNAP_POINTS } from '../../sheet-snap-points';
import { Text } from '../../Text';
import { heroStatsStack } from '../hero-layout';
import {
  buildCompareSheetModel,
  type CompareOwner,
  type CompareRowModel,
  type CompareViewer,
  type PublicContributionStanding,
} from './public-points-model';

const ROW_AVATAR_SIZE = 28;

export type PublicPointsCompareSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** After the sheet has opened and laid out. */
  onPresented?: () => void;
  /** After the close animation has settled. */
  onFullyDismissed?: () => void;
  /** The profile's owner, from `compareOwnerOf`: `name` is the first name the copy uses. */
  owner: CompareOwner;
  standing: PublicContributionStanding;
  /** Who is looking. Null (signed out, or their flag is off) leaves the "You" row out. */
  viewer: CompareViewer | null;
  /** The "You" row: closes the sheet and opens Your points. */
  onOpenYourPoints: () => void;
};

export const PublicPointsCompareSheet = memo(function PublicPointsCompareSheet({
  visible,
  onClose,
  onPresented,
  onFullyDismissed,
  owner,
  standing,
  viewer,
  onOpenYourPoints,
}: PublicPointsCompareSheetProps) {
  const { variant } = useTheme();
  const { t, i18n } = useTranslation('contributions');
  const { t: tCommon } = useTranslation('common');
  const locale = i18n.language;
  const model = useMemo(
    () => buildCompareSheetModel(owner, standing, viewer, t, locale),
    [owner, standing, viewer, t, locale],
  );
  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      onPresented={onPresented}
      onFullyDismissed={onFullyDismissed}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable
      contentContainerStyle={styles.content}
      header={
        <SheetTopBar
          title={t('shelf.title')}
          trailing={{ label: tCommon('actions.done'), kind: 'forward', onPress: onClose, testID: 'public-points-done' }}
        />
      }
    >
      <View style={styles.body} testID="public-points-sheet">
        <View style={styles.heading}>
          <Text variant="title2" emphasized accessibilityRole="header">
            {model.title}
          </Text>
          <Text variant="subheadline" tone="secondary">
            {model.summary}
          </Text>
        </View>
        <InsetGroupedList separatorInset="compact" testID="public-points-compare">
          {model.rows.map((row) =>
            row.key === 'viewer' ? (
              <PressableSurface
                key={row.key}
                feedback={hidesNavigationChevron(variant) ? 'opacity' : 'none'}
                onPress={onOpenYourPoints}
                accessibilityRole="button"
                accessibilityLabel={row.accessibilityLabel}
                style={insetGroupedRowStyles.row}
                testID="public-points-you"
              >
                <CompareRowContent row={row} chevron />
              </PressableSurface>
            ) : (
              <View
                key={row.key}
                accessible
                accessibilityLabel={row.accessibilityLabel}
                style={insetGroupedRowStyles.row}
                testID="public-points-owner"
              >
                <CompareRowContent row={row} chevron={false} />
              </View>
            ),
          )}
        </InsetGroupedList>
        <View style={styles.explain}>
          <Text variant="title3" emphasized accessibilityRole="header">
            {t('explain.title')}
          </Text>
          <HowPointsWorkBody />
        </View>
      </View>
    </ModalSheet>
  );
});

/**
 * Avatar, name and rung, the points right-aligned; the "You" row adds a chevron. From the
 * stacking text size the points sit under the rung, as on the shelf, instead of in a trailing
 * column that leaves the name and rung too narrow for one word.
 */
function CompareRowContent({ row, chevron }: { row: CompareRowModel; chevron: boolean }) {
  const stacked = heroStatsStack(useWindowDimensions().fontScale);
  return (
    <>
      <View style={styles.avatarSlot}>
        <Avatar uri={row.avatarUri} name={row.avatarName} size={ROW_AVATAR_SIZE} />
      </View>
      {stacked ? (
        <View style={insetGroupedRowStyles.text} testID="public-points-row-stack">
          <Text variant="body">{row.name}</Text>
          <Text variant="subheadline" tone="secondary">
            {row.rung}
          </Text>
          <Text variant="body" numeric>
            {row.points}
          </Text>
        </View>
      ) : (
        <>
          <View style={styles.rowText}>
            <Text variant="body">{row.name}</Text>
            <Text variant="subheadline" tone="secondary">
              {row.rung}
            </Text>
          </View>
          <Text variant="body" numeric style={styles.points}>
            {row.points}
          </Text>
        </>
      )}
      {chevron ? <NavigationChevron /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[6] },
  body: { gap: spacing[5] },
  heading: { gap: spacing[1] },
  // The compact art slot's width, so the text starts where the separators do.
  avatarSlot: { width: ART_SLOTS.compact.width, flexShrink: 0, alignItems: 'center' },
  // Name then rung on one line, wrapping below the stacking text size.
  rowText: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing[2],
  },
  points: { flexShrink: 0, textAlign: 'right' },
  explain: { gap: spacing[3] },
});
