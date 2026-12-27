import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { borderRadius, spacing } from '../../theme/tokens';
import { ClimbRowReservedLine } from '../ClimbRowReservedLine';
import type { TextVariant } from '../Text';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { formatClock } from '../video-compare/format-clock';
import { AttemptStill } from './AttemptStill';
import { reviewHeaderStyles } from './ReviewGroupHeader';
import { reviewRowStyles } from './ReviewRow';
import { isLargeText, isStackedRow, noteHeight } from './review-metrics';
import { useReviewText } from './review-text';
import { reviewStill } from './review-still';

/** More would only be rows under the edge of the screen. */
const mostRows = 8;
const rowsInPile = 3;

/** A line of text that is not known yet, as high as the real one at any text size. */
export function Bar({ variant, width }: { variant: TextVariant; width: number }) {
  return (
    <View style={{ width }}>
      <ClimbRowReservedLine variant={variant} />
      <View style={styles.bar} />
    </View>
  );
}

/** The climb of a pile before anybody knows which one it is. */
export function WaitingHeader() {
  const isLarge = isLargeText(useWindowDimensions().fontScale);
  return (
    <View
      style={[reviewHeaderStyles.header, isLarge && reviewHeaderStyles.stacked]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.heading, isLarge ? reviewHeaderStyles.whole : reviewHeaderStyles.beside]}>
        <View style={[reviewHeaderStyles.unknown, styles.box]} />
        <View style={reviewHeaderStyles.words}>
          <Bar variant="headline" width={140} />
          <Bar variant="footnote" width={90} />
        </View>
      </View>
      {isLarge ? <Bar variant="subheadline" width={90} /> : null}
    </View>
  );
}

type RowProps = {
  isLast: boolean;
  /** Without it the video is not here yet. */
  video?: { archive: Archive; clip: ReviewClip };
};

type VideoProps = NonNullable<RowProps['video']> & { line: StyleProp<ViewStyle> };

function Video({ archive, clip, line }: VideoProps) {
  const { timeOf } = useReviewText();
  const still = useMemo(() => reviewStill(clip), [clip]);
  return (
    <>
      <AttemptStill archive={archive} attempt={still} style={reviewRowStyles.still} />
      <View style={reviewRowStyles.words}>
        <Text variant="headline" numeric color={colors.label}>
          {timeOf(clip)}
        </Text>
        <View style={line}>
          <Text variant="footnote" numeric color={colors.secondaryLabel}>
            {formatClock(clip.durationMs / 1000)}
          </Text>
        </View>
      </View>
    </>
  );
}

/** A row as high as the real one. It never says what a video shows before the logbook had its say. */
export const WaitingRow = memo(function WaitingRow({ isLast, video }: RowProps) {
  const { t } = useTranslation('video');
  const { width, fontScale } = useWindowDimensions();
  const isStacked = isStackedRow(width, fontScale);
  // One line in the real row too, which rounds its height.
  const detail = !isLargeText(fontScale) && { height: noteHeight(fontScale) };
  return (
    <View
      style={[reviewRowStyles.row, isLast && reviewRowStyles.last, isStacked && reviewRowStyles.stacked]}
      accessibilityElementsHidden={!video}
      importantForAccessibility={video ? 'auto' : 'no-hide-descendants'}
      testID={video ? undefined : 'skeleton-row'}
    >
      <View style={[reviewRowStyles.open, isStacked ? reviewRowStyles.openStacked : reviewRowStyles.openBeside]}>
        {video ? (
          <Video {...video} line={detail} />
        ) : (
          <>
            <View style={[reviewRowStyles.still, styles.box]} />
            <View style={reviewRowStyles.words}>
              <Bar variant="headline" width={72} />
              <View style={detail}>
                <Bar variant="footnote" width={36} />
              </View>
            </View>
          </>
        )}
      </View>
      {/* The room of the pill, which can go on a line of its own with large text. */}
      <View style={styles.pill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Text variant="subheadline">{t('bulk.unreviewed')}</Text>
      </View>
    </View>
  );
});

/** Piles for the videos that are on their way. Without a number there are three of them. */
export function SkeletonPiles({ count }: { count: number | null }) {
  const rows = Math.min(count ?? 3 * 2, mostRows);
  const size = count === null ? 2 : rowsInPile;
  const piles = Array.from({ length: Math.ceil(rows / size) }, (_, pile) => Math.min(size, rows - pile * size));
  return piles.map((length, pile) => (
    <View key={pile}>
      <WaitingHeader />
      {Array.from({ length }, (_, row) => (
        <WaitingRow key={row} isLast={row === length - 1} />
      ))}
    </View>
  ));
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  box: { backgroundColor: colors.chromeFill },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '25%',
    bottom: '25%',
    borderRadius: borderRadius.sm,
    backgroundColor: colors.chromeFill,
  },
  pill: { minHeight: 44, paddingHorizontal: spacing[3], justifyContent: 'center', opacity: 0 },
});
