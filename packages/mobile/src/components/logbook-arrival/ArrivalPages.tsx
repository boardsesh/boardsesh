// The arrival replay's pages. Each draws one page of `buildArrivalReplay`;
// the frame (top bar, segments, the count page's frost) is LogbookArrivalView.
import { memo, useMemo } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';
import type {
  ArrivalCountPage,
  ArrivalFlashesPage,
  ArrivalGoToPage,
  ArrivalHardestPage,
} from '../../lib/logbook-import/arrival-replay-model';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { getCachedDateTimeFormat, getCachedNumberFormat } from '../../lib/intl-formatter-cache';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { textStyles } from '../../theme/typography';
import { Text } from '../Text';
import { ArrivalClimbBoard } from './ArrivalClimbBoard';
import { useCountUp } from './use-count-up';

/** The count page's frost: the top of the screen, behind the top bar. */
export const COUNT_FROST_HEIGHT = 440;
/** Where the count's number starts, so it sits on the frost's faded foot. */
const COUNT_TOP = COUNT_FROST_HEIGHT - 150;
/** The big number: twice the large title (68pt), so it reads from arm's length. */
const COUNT_DISPLAY_SIZE = (textStyles.largeTitle.fontSize ?? 34) * 2;
const BOARD_MAX_WIDTH = 340;
const LONG_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
const SHORT_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

function useFormattedDate(iso: string | null, options: Intl.DateTimeFormatOptions): string | null {
  const { i18n } = useTranslation();
  return useMemo(() => {
    const ms = Date.parse(iso ?? '');
    return Number.isFinite(ms) ? getCachedDateTimeFormat(i18n.language, options).format(ms) : null;
  }, [iso, options, i18n.language]);
}

/** Page 1: the count, counting up over 900 ms (at once under Reduce Motion). */
export const CountPage = memo(function CountPage({
  page,
  brand,
  animate,
}: {
  page: ArrivalCountPage;
  brand: string;
  animate: boolean;
}) {
  const { t, i18n } = useTranslation('you');
  const { systemColors } = useTheme();
  const shown = useCountUp(page.count, animate);
  const number = getCachedNumberFormat(i18n.language).format(shown);
  const since = useFormattedDate(page.since, LONG_DATE);
  const sends = page.unit === 'sends';
  const label = sends
    ? t('mobile.logbookArrival.replay.countSends', { count: page.count })
    : t('mobile.logbookArrival.replay.countTicks', { count: page.count });
  const sinceSentence = () => {
    if (since) {
      return sends
        ? t('mobile.logbookArrival.replay.sinceSends', { brand, date: since })
        : t('mobile.logbookArrival.replay.sinceTicks', { brand, date: since });
    }
    return sends
      ? t('mobile.logbookArrival.replay.allSends', { brand })
      : t('mobile.logbookArrival.replay.allTicks', { brand });
  };
  const years = page.years > 0 ? ` ${t('mobile.logbookArrival.replay.years', { count: page.years })}` : '';
  const finalNumber = getCachedNumberFormat(i18n.language).format(page.count);
  return (
    <View
      style={styles.countBlock}
      accessible
      accessibilityLabel={`${finalNumber} ${label}. ${sinceSentence()}${years}`}
    >
      <Text style={styles.display} numeric adjustsFontSizeToFit numberOfLines={1}>
        {number}
      </Text>
      <Text variant="title2" style={styles.centred}>
        {label}
      </Text>
      <Text variant="body" color={systemColors.secondaryLabel} style={[styles.centred, styles.countBody]}>
        {sinceSentence()}
        {years}
      </Text>
    </View>
  );
});

function ClimbCaption({
  title,
  name,
  grade,
  detail,
}: {
  title: string;
  name: string;
  grade: { label: string; color: string | null } | null;
  detail: string;
}) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.climbCaption}>
      <Text variant="title1" style={styles.centred}>
        {title}
      </Text>
      <Text variant="headline" style={styles.centred}>
        {name}
        {grade ? (
          <Text variant="headline" color={grade.color ?? systemColors.label}>
            {` ${grade.label}`}
          </Text>
        ) : null}
      </Text>
      <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.centred}>
        {detail}
      </Text>
    </View>
  );
}

function useBoardBox() {
  const { width, height } = useWindowDimensions();
  return { maxWidth: Math.min(width - spacing[4] * 2, BOARD_MAX_WIDTH), maxHeight: height * 0.5 };
}

/** Page 2: the hardest send on the board, the grade in its colour under it. Nothing over the art. */
export const HardestPage = memo(function HardestPage({
  page,
  boardType,
  onArtReadinessChange,
}: {
  page: ArrivalHardestPage;
  boardType: string;
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
}) {
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  const box = useBoardBox();
  const date = useFormattedDate(page.climb.climbedAt, SHORT_DATE);
  const detail = t('mobile.logbookArrival.replay.climbCaption', { date: date ?? '', angle: page.climb.angle });
  return (
    <View>
      <Text variant="title1" style={styles.pageTitle}>
        {t('mobile.logbookArrival.replay.hardestTitle')}
      </Text>
      <View style={styles.boardSlot}>
        <ArrivalClimbBoard
          boardType={boardType}
          climb={page.climb}
          {...box}
          onArtReadinessChange={onArtReadinessChange}
        />
      </View>
      <View style={styles.climbCaption}>
        {page.grade ? (
          <Text variant="title1" color={page.grade.color ?? systemColors.label} style={styles.centred}>
            {page.grade.label}
          </Text>
        ) : null}
        <Text variant="headline" style={styles.centred}>
          {page.climb.name}
        </Text>
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.centred}>
          {detail}
        </Text>
      </View>
    </View>
  );
});

/** The last page: the go-to climb, sent three times or more. */
export const GoToPage = memo(function GoToPage({
  page,
  boardType,
  onArtReadinessChange,
}: {
  page: ArrivalGoToPage;
  boardType: string;
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
}) {
  const { t } = useTranslation('you');
  const box = useBoardBox();
  const date = useFormattedDate(page.climb.climbedAt, SHORT_DATE);
  return (
    <View>
      <Text variant="title1" style={styles.pageTitle}>
        {t('mobile.logbookArrival.replay.goToTitle')}
      </Text>
      <View style={styles.boardSlot}>
        <ArrivalClimbBoard
          boardType={boardType}
          climb={page.climb}
          {...box}
          onArtReadinessChange={onArtReadinessChange}
        />
      </View>
      <ClimbCaption
        title={t('mobile.logbookArrival.replay.goToSent', { count: page.sendCount })}
        name={page.climb.name}
        grade={page.grade}
        detail={t('mobile.logbookArrival.replay.lastSent', { date: date ?? '', angle: page.climb.angle })}
      />
    </View>
  );
});

/** The last page when no climb was sent three times: how many went first go. */
export const FlashesPage = memo(function FlashesPage({ page }: { page: ArrivalFlashesPage }) {
  const { t, i18n } = useTranslation('you');
  const { systemColors } = useTheme();
  return (
    <View>
      <Text variant="title1" style={styles.pageTitle}>
        {t('mobile.logbookArrival.replay.flashesTitle')}
      </Text>
      <View style={styles.flashesBlock}>
        <Text style={styles.display} numeric adjustsFontSizeToFit numberOfLines={1}>
          {getCachedNumberFormat(i18n.language).format(page.count)}
        </Text>
        <Text variant="title2" style={styles.centred}>
          {t('mobile.logbookArrival.replay.flashes', { count: page.count })}
        </Text>
        <Text variant="body" color={systemColors.secondaryLabel} style={[styles.centred, styles.countBody]}>
          {t('mobile.logbookArrival.replay.flashesBody', { count: page.sendCount })}
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  countBlock: { paddingTop: COUNT_TOP, alignItems: 'center', gap: spacing[1] },
  flashesBlock: { paddingTop: spacing[8], alignItems: 'center', gap: spacing[1] },
  display: {
    fontSize: COUNT_DISPLAY_SIZE,
    lineHeight: Math.round(COUNT_DISPLAY_SIZE * 1.18),
    fontWeight: '700',
    letterSpacing: -1,
    textAlign: 'center',
  },
  centred: { textAlign: 'center' },
  countBody: { marginTop: spacing[2], paddingHorizontal: spacing[4] },
  pageTitle: { marginTop: spacing[5] },
  boardSlot: { alignItems: 'center', marginTop: spacing[5] },
  climbCaption: { alignItems: 'center', marginTop: spacing[4], gap: 2 },
});
