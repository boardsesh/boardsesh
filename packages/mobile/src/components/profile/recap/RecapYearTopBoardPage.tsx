import { fewerYearBoardRingRunnersUp, YEAR_BOARD_RING_RUNNERS_UP, type YearRecapPage } from '@boardsesh/profile-stats';
import { memo, useCallback, useState } from 'react';
import { type LayoutChangeEvent, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { textFontScale } from '../../../theme/dynamic-type';
import { spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { StoryPageLayout, storyPageStyles, useStorySlot } from '../../story-player/StoryPageLayout';
import type { RecapFormat } from './recap-page-text';
import { yearTopBoardPageText, type TopBoardLegendRow } from './recap-top-board-page-text';
import { boardRingColor, RecapBoardRing } from './RecapBoardRing';

type TopBoardPage = Extract<YearRecapPage, { kind: 'yearTopBoard' }>;

/** The ring's largest size above a legend, and alone for a year on one board. */
const RING_MAX = 256;
const RING_ONLY_MAX = 280;
/** Under this the share in the middle stops reading: the ring gives way. */
const RING_MIN = 112;
/** The ring never takes more of the page's width than this. */
const RING_WIDTH_SHARE = 0.66;
const RING_GAP = spacing[6];
const SWATCH = 12;
// The legend grows with Dynamic Type, then stops, so at the largest sizes the ring and a row or
// two still fit under the headline; the names wrap at any size and are never cut.
const LEGEND_SCALE_CAP = 1.5;

/** One legend row: the swatch beside the first line, the name wrapping in its column, the numbers at the end. */
const LegendRow = memo(function LegendRow({ row, lineHeight }: { row: TopBoardLegendRow; lineHeight: number }) {
  return (
    <View style={styles.row}>
      <View style={[styles.swatchLine, { height: lineHeight }]}>
        <View style={[styles.swatch, { backgroundColor: boardRingColor(row) }]} />
      </View>
      <Text
        variant="body"
        emphasized
        maxFontSizeMultiplier={LEGEND_SCALE_CAP}
        color={storyColors.label}
        style={styles.rowName}
      >
        {row.name}
      </Text>
      <Text variant="body" numeric maxFontSizeMultiplier={LEGEND_SCALE_CAP} color={storyColors.secondaryLabel}>
        {row.value}
      </Text>
    </View>
  );
});

/** The legend's laid-out height, and the runner-up count it was laid out with. */
type LegendSize = { runnersUp: number; height: number };

/** The legend's height for the rows it shows now: 0 when it is not drawn, null until it has laid out with them. */
function legendHeightOf(shows: boolean, legend: LegendSize | null, runnersUp: number): number | null {
  if (!shows) {
    return 0;
  }
  return legend?.runnersUp === runnersUp ? legend.height : null;
}

export type RecapYearTopBoardPageProps = {
  page: TopBoardPage;
  format: RecapFormat;
  /** Sweep the ring in on arrival; off under Reduce Motion, a screen reader or a capture. */
  animate: boolean;
};

/**
 * The year's most climbed board: its name in the headline, a ring of every board's share of the
 * year's sends with the top board's share in the middle, a legend naming each segment, and the top
 * board's sends, days and angle at the foot. A year on one board draws the whole ring and no
 * legend. When the room runs short (large text, a small phone) the ring shrinks first, then the
 * boards after the top one fold into "Other" one at a time, then the ring goes, then the legend;
 * the names wrap and are never cut. VoiceOver reads the page's one sentence either way.
 */
export const RecapYearTopBoardPage = memo(function RecapYearTopBoardPage({
  page,
  format,
  animate,
}: RecapYearTopBoardPageProps) {
  const [runnersUp, setRunnersUp] = useState(YEAR_BOARD_RING_RUNNERS_UP);
  const [legendGone, setLegendGone] = useState(false);
  const [legend, setLegend] = useState<LegendSize | null>(null);
  const text = yearTopBoardPageText(page, format, runnersUp);
  const [slot, onSlotLayout] = useStorySlot();
  const { fontScale } = useWindowDimensions();
  const { textStyles } = useTheme();
  const legendScale = Math.min(textFontScale('body', fontScale, Platform.OS), LEGEND_SCALE_CAP);
  const lineHeight = (textStyles.body.lineHeight ?? 22) * legendScale;

  const showsLegend = !text.only && !legendGone;
  const legendHeight = legendHeightOf(showsLegend, legend, runnersUp);
  const measured = slot.width > 0 && legendHeight !== null;
  const room = measured ? slot.height - (legendHeight > 0 ? legendHeight + RING_GAP : 0) : 0;
  const ringSize = Math.floor(Math.min(text.only ? RING_ONLY_MAX : RING_MAX, slot.width * RING_WIDTH_SHARE, room));
  // The ring's segments are named only in the legend, so with several boards it never shows alone.
  const drawsRing = measured && (text.only || showsLegend) && ringSize >= RING_MIN;
  if (measured && !drawsRing) {
    const fewer = showsLegend ? fewerYearBoardRingRunnersUp(page.board, runnersUp) : null;
    if (fewer !== null) {
      setRunnersUp(fewer);
    } else if (showsLegend && legendHeight !== null && legendHeight > slot.height) {
      setLegendGone(true);
    }
  }
  const onLegendLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = Math.round(event.nativeEvent.layout.height);
      setLegend((previous) =>
        previous?.runnersUp === runnersUp && previous.height === height ? previous : { runnersUp, height },
      );
    },
    [runnersUp],
  );

  return (
    <StoryPageLayout
      heading={
        <Text variant="title1" emphasized color={storyColors.label} accessibilityRole="header">
          {text.runs.map((run, index) => (
            <Text
              key={`${index}-${run.text}`}
              variant="title1"
              emphasized
              color={run.tone === 'quiet' ? storyColors.secondaryLabel : storyColors.label}
            >
              {run.text}
            </Text>
          ))}
        </Text>
      }
      caption={
        <>
          <Text variant="title3" color={storyColors.label}>
            {`${text.share} ${text.days}`}
          </Text>
          {text.angle ? (
            <Text variant="title3" color={storyColors.secondaryLabel}>
              {text.angle}
            </Text>
          ) : null}
        </>
      }
      focusAlign="start"
    >
      <View style={storyPageStyles.slot} onLayout={onSlotLayout}>
        {slot.width > 0 ? (
          <View
            // Hidden until the ring's size is known, so nothing jumps when it lands.
            style={[styles.chart, !measured && styles.unmeasured]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {drawsRing ? (
              <RecapBoardRing ring={text.ring} size={ringSize} centre={text.centre} animate={animate} />
            ) : null}
            {showsLegend ? (
              <View style={styles.legend} onLayout={onLegendLayout}>
                {text.legend.map((row) => (
                  <LegendRow key={row.key} row={row} lineHeight={lineHeight} />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </StoryPageLayout>
  );
});

const styles = StyleSheet.create({
  chart: { alignSelf: 'stretch', alignItems: 'center', gap: RING_GAP },
  unmeasured: { opacity: 0 },
  legend: { alignSelf: 'stretch', gap: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  swatchLine: { justifyContent: 'center' },
  swatch: { width: SWATCH, height: SWATCH, borderRadius: SWATCH / 2 },
  rowName: { flex: 1 },
});
