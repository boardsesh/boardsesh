import type { YearRecapPage } from '@boardsesh/profile-stats';
import { memo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { StoryPageLayout, storyPageStyles, useStorySlot } from '../../story-player/StoryPageLayout';
import { barShare } from '../bar-scale';
import type { RecapFormat } from './recap-page-text';
import { RecapHero } from './RecapStoryPages';
import { RecapYearMonthBars } from './RecapYearMonthBars';
import { yearBoardsPageText, yearMonthsPageText, yearSendsPageText, type yearMonthMarks } from './year-recap-page-text';

type YearPageOf<Kind extends YearRecapPage['kind']> = Extract<YearRecapPage, { kind: Kind }>;
type MonthMark = ReturnType<typeof yearMonthMarks>[number];

const STRIP_HEIGHT = 10;
const STRIP_LETTER_CAP = 1.5;

function stripLook(mark: MonthMark) {
  if (mark.upcoming) {
    return styles.stripAhead;
  }
  return mark.climbed ? styles.stripClimbed : styles.stripRest;
}

/** Twelve steps, one a month: lit for a month climbed, a ring for one without, dashed for one to come. */
function YearMonthStrip({ months }: { months: readonly MonthMark[] }) {
  return (
    <View style={styles.strip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {months.map((mark) => (
        <View key={mark.key} style={styles.stripMonth}>
          <View style={[styles.stripStep, stripLook(mark)]} />
          <Text
            variant="caption2"
            numberOfLines={1}
            maxFontSizeMultiplier={STRIP_LETTER_CAP}
            color={mark.upcoming ? storyColors.tertiaryLabel : storyColors.secondaryLabel}
            style={styles.centred}
          >
            {mark.letter}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** The title: the year, the sends as the hero, the days under them, and the twelve months as a strip. */
export const RecapYearTitlePage = memo(function RecapYearTitlePage({
  page,
  format,
  animate,
}: {
  page: YearPageOf<'yearSends'>;
  format: RecapFormat;
  animate: boolean;
}) {
  const text = yearSendsPageText(page, format);
  const [slot, onLayout] = useStorySlot();
  return (
    <StoryPageLayout
      heading={
        <Text variant="title3" emphasized color={storyColors.secondaryLabel} accessibilityRole="header">
          {text.eyebrow}
        </Text>
      }
      caption={
        <>
          <YearMonthStrip months={text.months} />
          {text.toCome ? (
            <Text variant="footnote" color={storyColors.secondaryLabel}>
              {text.toCome}
            </Text>
          ) : null}
        </>
      }
    >
      <View onLayout={onLayout}>
        {slot.width > 0 ? (
          <RecapHero value={page.sends} noun={text.noun} width={slot.width} animate={animate} format={format} />
        ) : null}
        <Text variant="title2" color={storyColors.secondaryLabel} style={styles.supporting}>
          {text.caption}
        </Text>
      </View>
    </StoryPageLayout>
  );
});

/** Volume: the twelve months as bars, the busiest month and day under them. */
export const RecapYearMonthsPage = memo(function RecapYearMonthsPage({
  page,
  format,
  animate,
}: {
  page: YearPageOf<'yearMonths'>;
  format: RecapFormat;
  animate: boolean;
}) {
  const text = yearMonthsPageText(page, format);
  const [slot, onLayout] = useStorySlot();
  return (
    <StoryPageLayout
      heading={
        <Text variant="title1" emphasized color={storyColors.label} accessibilityRole="header">
          {text.eyebrow}
        </Text>
      }
      caption={
        text.busiestMonth || text.busiestDay ? (
          <>
            {text.busiestMonth ? (
              <Text variant="title3" color={storyColors.label}>
                {text.busiestMonth}
              </Text>
            ) : null}
            {text.busiestDay ? (
              <Text variant="title3" color={storyColors.secondaryLabel}>
                {text.busiestDay}
              </Text>
            ) : null}
          </>
        ) : null
      }
    >
      <View style={storyPageStyles.slot} onLayout={onLayout}>
        {slot.height > 0 ? (
          <RecapYearMonthBars
            months={text.months}
            width={slot.width}
            height={Math.min(slot.height, 320)}
            counts
            notYet={text.notYet}
            animate={animate}
          />
        ) : null}
      </View>
    </StoryPageLayout>
  );
});

const BOARD_BAR_MAX = 28;
const BOARD_BAR_MIN_SHARE = 0.06;

/** Where the sends were: one row per board type, the climber's own numbers only. */
export const RecapYearBoardsPage = memo(function RecapYearBoardsPage({
  page,
  format,
}: {
  page: YearPageOf<'yearBoards'>;
  format: RecapFormat;
}) {
  const text = yearBoardsPageText(page, format);
  const fontScale = useWindowDimensions().fontScale;
  const most = text.boards.reduce((max, board) => Math.max(max, board.sends), 0);
  const barHeight = Math.round(Math.min(BOARD_BAR_MAX * Math.min(fontScale, 1.5), 40));
  return (
    <StoryPageLayout
      heading={
        <Text variant="title1" emphasized color={storyColors.label} accessibilityRole="header">
          {text.eyebrow}
        </Text>
      }
    >
      <View style={styles.boards} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {text.boards.map((board) => (
          <View key={board.key} style={styles.boardRow}>
            <View style={styles.boardLabels}>
              <Text variant="title3" emphasized color={storyColors.label} style={styles.boardName}>
                {board.board}
              </Text>
              <Text variant="title3" numeric color={storyColors.secondaryLabel}>
                {board.count}
              </Text>
            </View>
            <View style={[styles.boardTrack, { height: barHeight, borderRadius: barHeight / 2 }]}>
              <View
                style={[
                  styles.boardBar,
                  {
                    width: `${barShare(board.sends, most, BOARD_BAR_MIN_SHARE) * 100}%`,
                    borderRadius: barHeight / 2,
                  },
                ]}
              />
            </View>
          </View>
        ))}
      </View>
    </StoryPageLayout>
  );
});

const styles = StyleSheet.create({
  supporting: { marginTop: spacing[1] },
  centred: { textAlign: 'center' },
  strip: { flexDirection: 'row', gap: spacing[1] },
  stripMonth: { flex: 1, gap: spacing[1] },
  stripStep: { height: STRIP_HEIGHT, borderRadius: STRIP_HEIGHT / 2, borderCurve: 'continuous' },
  stripClimbed: { backgroundColor: storyColors.fill },
  stripRest: { borderWidth: 1.5, borderColor: storyColors.quiet },
  stripAhead: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: storyColors.quiet },
  boards: { alignSelf: 'stretch', gap: spacing[6] },
  boardRow: { gap: spacing[2] },
  boardLabels: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: spacing[3] },
  boardName: { flexShrink: 1 },
  boardTrack: { alignSelf: 'stretch', backgroundColor: storyColors.quiet, overflow: 'hidden' },
  boardBar: { height: '100%', backgroundColor: storyColors.fill, borderCurve: 'continuous' },
});
