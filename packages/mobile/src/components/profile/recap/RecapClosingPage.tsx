import { RECAP_MIN_SENDS, type RecapPage, type YearRecapPage } from '@boardsesh/profile-stats';
import { memo, useEffect, type ReactNode } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { announceQueued } from '../../../lib/announce-queued';
import type { RecapShareError } from '../../../lib/profile-summary/use-recap-share';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { StoryPageLayout, useStorySlot } from '../../story-player/StoryPageLayout';
import { heroStatsStack } from '../hero-layout';
import { ProfileGradePill } from '../ProfileGradePill';
import { RecapMonthCalendar, recapCalendarHeight } from './RecapMonthCalendar';
import { sharePageText, type RecapFormat } from './recap-page-text';
import { RecapYearMonthBars } from './RecapYearMonthBars';
import { yearMonthMarks, yearSharePageText } from './year-recap-page-text';

type PageOf<Kind extends RecapPage['kind']> = Extract<RecapPage, { kind: Kind }>;
type YearSharePage = Extract<YearRecapPage, { kind: 'yearShare' }>;

// The year's twelve bars in the card: as wide as the card, about a third as tall, within these.
const YEAR_BARS_MIN = 72;
const YEAR_BARS_MAX = 132;

export type RecapShareControls = {
  available: boolean;
  sharing: boolean;
  error: RecapShareError | null;
  onShare: () => void;
};

function errorText(error: RecapShareError, t: RecapFormat['t']): string {
  switch (error) {
    case 'offline':
      return t('mobile.profileSummary.recap.errorOffline');
    case 'rateLimited':
      return t('mobile.profileSummary.recap.errorRateLimited');
    case 'unavailable':
      return t('mobile.profileSummary.recap.errorUnavailable');
    case 'failed':
      return t('mobile.profileSummary.recap.errorFailed');
  }
}

const CARD_PADDING = spacing[5];

/** One closing number over its label; at large text the number leads its label on one row. */
function ClosingStat({ label, stacked, children }: { label: string; stacked: boolean; children: ReactNode }) {
  return (
    <View style={stacked ? styles.statRow : styles.stat}>
      {children}
      <Text variant="footnote" color={storyColors.secondaryLabel} style={stacked ? styles.statRowLabel : null}>
        {label}
      </Text>
    </View>
  );
}

/**
 * The closing page: a card with the numbers the share image draws, in its order (the month or
 * year, the sends and days, the month's calendar or the year's twelve bars, then sessions,
 * flashes and the hardest send). Share is the top bar's action; the private note and any error
 * sit under the card. Errors show here, not in a toast, because a toast draws behind this
 * full-screen route.
 */
export const RecapClosingPage = memo(function RecapClosingPage({
  page,
  share,
  isPrivate,
  format,
}: {
  page: PageOf<'share'> | YearSharePage;
  /** Null for a "so far" recap: there is no card for it, so the page says how a month earns one. */
  share: RecapShareControls | null;
  isPrivate: boolean;
  format: RecapFormat;
}) {
  const { t } = format;
  const text = page.kind === 'share' ? sharePageText(page, format) : yearSharePageText(page, format);
  const stacked = heroStatsStack(useWindowDimensions().fontScale);
  const [slot, onLayout] = useStorySlot();
  const error = share?.error ? errorText(share.error, t) : null;
  useEffect(() => {
    // Android reads the live region; iOS needs the announcement.
    if (error && Platform.OS === 'ios') {
      announceQueued(error);
    }
  }, [error]);

  const days = page.kind === 'share' ? page.days : null;
  const innerWidth = Math.max(0, slot.width - CARD_PADDING * 2);
  // As tall as the width allows, then the card shrinks it before any number moves off the page.
  let pictureHeight = 0;
  if (days) {
    pictureHeight = recapCalendarHeight(days, format.language, innerWidth);
  } else if (page.kind === 'yearShare' && innerWidth > 0) {
    pictureHeight = Math.round(Math.max(YEAR_BARS_MIN, Math.min(YEAR_BARS_MAX, innerWidth / 3)));
  }
  const months = page.kind === 'yearShare' ? yearMonthMarks(page.months, format) : null;

  const notes = (
    <>
      {!share && page.kind === 'share' ? (
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {t('mobile.profileSummary.recap.soFarNote', { min: RECAP_MIN_SENDS })}
        </Text>
      ) : null}
      {share?.available && isPrivate ? (
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {t('mobile.profileSummary.recap.privateNote')}
        </Text>
      ) : null}
      {error ? (
        <Text variant="footnote" color={storyColors.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </>
  );

  return (
    <StoryPageLayout caption={notes}>
      <View style={styles.card} onLayout={onLayout}>
        <Text variant="subheadline" emphasized color={storyColors.secondaryLabel}>
          {text.eyebrow}
        </Text>
        <Text variant="title1" emphasized color={storyColors.label} style={styles.lead}>
          {`${text.number} ${text.noun}`}
        </Text>
        <Text variant="subheadline" color={storyColors.secondaryLabel}>
          {text.caption}
        </Text>
        {days && pictureHeight > 0 ? (
          <CalendarSlot height={pictureHeight}>
            {(size) => (
              <RecapMonthCalendar days={days} language={format.language} width={size.width} height={size.height} />
            )}
          </CalendarSlot>
        ) : null}
        {months && pictureHeight > 0 ? (
          <CalendarSlot height={pictureHeight}>
            {(size) => (
              <RecapYearMonthBars
                months={months}
                width={size.width}
                height={size.height}
                counts={false}
                notYet={t('mobile.profileSummary.recap.notYet')}
                animate={false}
              />
            )}
          </CalendarSlot>
        ) : null}
        <View style={[styles.divider, stacked ? styles.statsStacked : styles.stats]}>
          <ClosingStat label={t('mobile.profileSummary.stats.sessions')} stacked={stacked}>
            <Text variant="title2" emphasized numeric color={storyColors.label}>
              {text.sessions}
            </Text>
          </ClosingStat>
          <ClosingStat label={t('mobile.profileSummary.stats.flashes')} stacked={stacked}>
            <Text variant="title2" emphasized numeric color={storyColors.label}>
              {text.flashes}
            </Text>
          </ClosingStat>
          <ClosingStat label={t('mobile.profileSummary.stats.hardest')} stacked={stacked}>
            {text.hardest ? (
              <View style={styles.pillRow}>
                <ProfileGradePill grade={text.hardest} />
              </View>
            ) : (
              <Text variant="title2" emphasized color={storyColors.tertiaryLabel}>
                –
              </Text>
            )}
          </ClosingStat>
        </View>
      </View>
    </StoryPageLayout>
  );
});

/** The calendar's room in the card: its natural height, given up first when the page runs short. */
function CalendarSlot({
  height,
  children,
}: {
  height: number;
  children: (size: { width: number; height: number }) => ReactNode;
}) {
  const [slot, onLayout] = useStorySlot();
  return (
    <View style={[styles.calendarSlot, { height }]} onLayout={onLayout}>
      {slot.width > 0 ? children(slot) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexShrink: 1,
    minHeight: 0,
    padding: CARD_PADDING,
    borderRadius: borderRadius.xl,
    borderCurve: 'continuous',
    backgroundColor: storyColors.card,
  },
  lead: { marginTop: spacing[1] },
  calendarSlot: { flexShrink: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', marginTop: spacing[5] },
  divider: {
    marginTop: spacing[5],
    paddingTop: spacing[4],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: storyColors.separator,
  },
  stats: { flexDirection: 'row' },
  stat: { flex: 1, gap: 2, alignItems: 'flex-start', justifyContent: 'flex-end' },
  statsStacked: { gap: spacing[2] },
  statRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: spacing[2] },
  statRowLabel: { flexShrink: 1 },
  pillRow: { minHeight: 28, justifyContent: 'center' },
});
