// The Points shelf's one row (#8409): the rung, the points to the next one and
// the progress track, with a chevron on Liquid Glass. The whole row opens Your points. Neither
// line has a line limit: at the largest text sizes they wrap and the row grows,
// so "Rung 4" and the numbers are never cut off.

import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { textFontScale } from '../../../theme/dynamic-type';
import { spacing } from '../../../theme/tokens';
import type { TypeStyle } from '../../../theme/typography';
import { POINTS_PROGRESS_TRACK_BLOCK_HEIGHT, PointsProgressTrack } from '../../contributions/PointsProgressTrack';
import { useTheme } from '../../../providers/theme-provider';
import { hidesNavigationChevron, NavigationChevron } from '../../NavigationChevron';
import { InsetGroupedList, insetGroupedRowStyles } from '../../InsetGroupedList';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import type { PointsShelfModel } from './points-shelf-model';

/** The rung row's least height: two lines and the track at the default text size. Larger text grows it. */
export const POINTS_RUNG_ROW_HEIGHT = 88;

// The row's vertical padding and the gap between its text column's children,
// from `insetGroupedRowStyles` (`row` and `text`).
const ROW_PADDING_VERTICAL = spacing[3];
const TEXT_COLUMN_GAP = spacing[1];

/**
 * How tall the rung row draws at this text size with neither line wrapped, so
 * the placeholder before it holds the same space: the padding, the headline and
 * subheadline lines on their own Dynamic Type curves, the gaps and the track.
 * Pass the theme's `textStyles` (HIG or Material line heights) and `Platform.OS`.
 * Lines that wrap at the accessibility sizes still grow the row past this.
 */
export function pointsRungRowHeight(
  textStyles: { headline: TypeStyle; subheadline: TypeStyle },
  fontScale: number,
  platform: string,
): number {
  const headline = (textStyles.headline.lineHeight ?? 22) * textFontScale('headline', fontScale, platform);
  const subheadline = (textStyles.subheadline.lineHeight ?? 20) * textFontScale('subheadline', fontScale, platform);
  const content = headline + TEXT_COLUMN_GAP + subheadline + TEXT_COLUMN_GAP + POINTS_PROGRESS_TRACK_BLOCK_HEIGHT;
  return Math.max(POINTS_RUNG_ROW_HEIGHT, Math.ceil(ROW_PADDING_VERTICAL * 2 + content));
}

export type PointsShelfCompactProps = { model: PointsShelfModel; onOpen: () => void };

export const PointsShelfCompact = memo(function PointsShelfCompact({ model, onOpen }: PointsShelfCompactProps) {
  const { variant } = useTheme();
  return (
    <View style={styles.list}>
      <InsetGroupedList separatorInset="gutter">
        <PressableSurface
          feedback={hidesNavigationChevron(variant) ? 'opacity' : 'none'}
          onPress={onOpen}
          accessibilityLabel={model.rowAccessibilityLabel}
          style={[insetGroupedRowStyles.row, styles.row]}
          testID="profile-points-rung-row"
        >
          <View style={insetGroupedRowStyles.text}>
            <Text variant="headline">{model.title}</Text>
            <Text variant="subheadline" tone="secondary">
              {model.progress}
            </Text>
            <PointsProgressTrack fraction={model.progressFraction} />
          </View>
          <NavigationChevron />
        </PressableSurface>
      </InsetGroupedList>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: POINTS_RUNG_ROW_HEIGHT },
  list: { marginHorizontal: spacing[4] },
});
