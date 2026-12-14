import type { RecapMonthDays, RecapPage } from '@boardsesh/profile-stats';
import { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { StoryPageLayout, storyPageStyles, useStorySlot } from '../../story-player/StoryPageLayout';
import { useStoryCountUp } from '../../story-player/use-story-count-up';
import { dayNumbersInMonth, todayNumberInMonth } from '../calendar-grid';
import { RecapMonthCalendar } from './RecapMonthCalendar';
import { recapNumber, sendsPageText, sessionsPageText, type RecapFormat } from './recap-page-text';

type PageOf<Kind extends RecapPage['kind']> = Extract<RecapPage, { kind: Kind }>;

// The hero number is display type sized to the width it has, not to Dynamic Type: at its
// smallest it is already larger than any text size. Its noun and the line under it scale.
const HERO_MAX = 184;
const HERO_MIN = 72;
/** The share of the width the number may take; the noun sits beside it in the rest. */
const HERO_WIDTH_SHARE = 0.6;
/** A bold digit's advance, as a share of the font size. */
const DIGIT_ADVANCE = 0.62;

export function recapHeroFontSize(text: string, width: number): number {
  // Digits count whole; a separator (",", ".", a narrow space) is about 0.4 of one.
  const digits = text.replace(/\D/g, '').length;
  const glyphs = digits + (text.length - digits) * 0.4;
  const fitted = Math.floor((width * HERO_WIDTH_SHARE) / (DIGIT_ADVANCE * Math.max(2, glyphs)));
  return Math.max(HERO_MIN, Math.min(HERO_MAX, fitted));
}

/**
 * "14 sends": the number counts up, and its noun sits on the same baseline. The final value
 * holds the width while the number counts, so the noun never slides; it wraps under the
 * number when the two do not fit on one line.
 */
export function RecapHero({
  value,
  noun,
  width,
  animate,
  format,
}: {
  value: number;
  noun: string;
  width: number;
  animate: boolean;
  format: RecapFormat;
}) {
  const counted = useStoryCountUp(value, animate);
  const finalText = recapNumber(value, format);
  const fontSize = recapHeroFontSize(finalText, width);
  const heroStyle = {
    fontSize,
    // Figures have no descenders: a tight line keeps the line under the number close.
    lineHeight: Math.round(fontSize * 1.02),
    letterSpacing: -fontSize * 0.03,
    // A bold numeral's left side bearing, pulled back so the digit lines up with the text above.
    marginLeft: -Math.round(fontSize * 0.03),
  };
  // The line box keeps a descender's depth under the figures; give most of it back so the
  // line under the number reads as part of it.
  const tuck = { marginBottom: -Math.round(fontSize * 0.16) };
  return (
    <View style={styles.heroRow}>
      <View style={tuck}>
        <Text maxFontSizeMultiplier={1} style={[styles.hero, heroStyle, styles.hidden]}>
          {finalText}
        </Text>
        <Text maxFontSizeMultiplier={1} color={storyColors.label} style={[styles.hero, heroStyle, styles.overlay]}>
          {recapNumber(counted, format)}
        </Text>
      </View>
      <Text variant="title1" emphasized color={storyColors.label}>
        {noun}
      </Text>
    </View>
  );
}

const STRIP_GAP_SHARE = 0.45;

function dayDotLook(climbed: boolean, ahead: boolean) {
  if (climbed) {
    return styles.dotClimbed;
  }
  return ahead ? styles.dotAhead : styles.dotRest;
}
const STRIP_DOT_MAX = 12;

/** Every day of the month as one dot: filled for a day climbed, a ring for a rest day, faint for a day to come. */
function RecapDayStrip({ days, width }: { days: RecapMonthDays; width: number }) {
  const [year, month] = days.month.split('-').map(Number);
  const dayCount = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const climbed = new Set(dayNumbersInMonth(days.climbedDates, days.month));
  const today = todayNumberInMonth(days.today, days.month);
  const dot = Math.min(STRIP_DOT_MAX, Math.floor(width / (dayCount + (dayCount - 1) * STRIP_GAP_SHARE)));
  if (dot < 4) {
    return null;
  }
  const gap = Math.floor((width - dot * dayCount) / (dayCount - 1));
  return (
    <View style={[styles.strip, { gap }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: dayCount }, (_, index) => {
        const day = index + 1;
        const ahead = today !== null && day > today;
        const shape = { width: dot, height: dot, borderRadius: dot / 2 };
        return <View key={day} style={[shape, dayDotLook(climbed.has(day), ahead)]} />;
      })}
    </View>
  );
}

/** The title: the month, the sends as the hero, the days under them, and the month as a strip of days. */
export const RecapTitlePage = memo(function RecapTitlePage({
  page,
  format,
  animate,
}: {
  page: PageOf<'sends'>;
  format: RecapFormat;
  animate: boolean;
}) {
  const text = sendsPageText(page, format);
  const [slot, onLayout] = useStorySlot();
  return (
    <StoryPageLayout
      heading={
        <Text variant="title3" emphasized color={storyColors.secondaryLabel} accessibilityRole="header">
          {text.eyebrow}
        </Text>
      }
      caption={page.days && slot.width > 0 ? <RecapDayStrip days={page.days} width={slot.width} /> : null}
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

/** Consistency: how many days, how many sessions, and the month's calendar, centred and large. */
export const RecapSessionsPage = memo(function RecapSessionsPage({
  page,
  format,
}: {
  page: PageOf<'sessions'>;
  format: RecapFormat;
}) {
  const text = sessionsPageText(page, format);
  const [slot, onLayout] = useStorySlot();
  return (
    <StoryPageLayout
      heading={
        <>
          <Text variant="title1" emphasized color={storyColors.label} accessibilityRole="header">
            {text.headline}
          </Text>
          <Text variant="title3" color={storyColors.secondaryLabel}>
            {text.subline}
          </Text>
        </>
      }
    >
      <View style={storyPageStyles.slot} onLayout={onLayout}>
        <RecapMonthCalendar days={page.days} language={format.language} width={slot.width} height={slot.height} />
      </View>
    </StoryPageLayout>
  );
});

const styles = StyleSheet.create({
  heroRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: spacing[3] },
  hero: {
    // Proportional figures: a tabular 1 carries a wide gap on its left.
    fontWeight: '800',
    ...Platform.select({ android: { includeFontPadding: false }, default: {} }),
  },
  hidden: { opacity: 0 },
  overlay: { position: 'absolute', left: 0, top: 0 },
  supporting: { marginTop: spacing[1] },
  strip: { flexDirection: 'row', alignItems: 'center' },
  dotClimbed: { backgroundColor: storyColors.fill },
  dotRest: { borderWidth: 1.5, borderColor: storyColors.quiet },
  dotAhead: { backgroundColor: storyColors.quiet, transform: [{ scale: 0.5 }] },
});
