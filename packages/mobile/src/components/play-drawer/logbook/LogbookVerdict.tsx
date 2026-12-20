import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { parseTickTime, type ClimbVerdict, type LedgerDirections, type LedgerStatus } from '@boardsesh/profile-stats';
import { Text } from '../../Text';
import { Icon } from '../../Icon';
import { formatLedgerDate } from './day-label';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

const GLYPH_SIZE = 16;

type LogbookHeadlineProps = {
  /** A send or a flash. Picks the glyph only: the words carry the result. */
  sent: boolean;
  text: string;
};

/**
 * The Logbook card's headline line: one small glyph and the words. The glyph is
 * decoration (a green tick for a send, a grey dash otherwise), so the text is
 * the whole accessibility label.
 */
export const LogbookHeadline = memo(function LogbookHeadline({ sent, text }: LogbookHeadlineProps) {
  const { brandColors, systemColors } = useTheme();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={text} style={styles.row}>
      {sent ? (
        <Icon name="check.small" size={GLYPH_SIZE} color={brandColors.success} />
      ) : (
        <Icon name="minus" size={GLYPH_SIZE} color={systemColors.secondaryLabel} />
      )}
      <Text variant="headline" style={styles.headline}>
        {text}
      </Text>
    </View>
  );
});

type LogbookVerdictProps = {
  verdict: ClimbVerdict;
  /** Only on a board that can mirror: the line then names both directions. */
  directions?: LedgerDirections;
  todayKey: string;
  yesterdayKey: string;
};

function isSentStatus(status: LedgerStatus | undefined): boolean {
  return status === 'flash' || status === 'send';
}

function formatWhen(climbedAt: string, todayKey: string, yesterdayKey: string, t: TFunction<'session'>): string {
  const dayKey = parseTickTime(climbedAt).format('YYYY-MM-DD');
  if (dayKey === todayKey) {
    return t('mobile.logbook.whenToday');
  }
  if (dayKey === yesterdayKey) {
    return t('mobile.logbook.whenYesterday');
  }
  return t('mobile.logbook.whenOnDate', { date: formatLedgerDate(dayKey, todayKey) });
}

/**
 * The verdict on a board that can mirror, led by the direction on the board
 * now. Null when neither direction is sent at the verdict's angle: the plain
 * "No send yet" line already covers both.
 */
function directionHeadline(
  directions: LedgerDirections,
  todayKey: string,
  yesterdayKey: string,
  t: TFunction<'session'>,
): { sent: boolean; text: string } | null {
  const mirrorShown = directions.shown === 'mirror';
  const shown = mirrorShown ? directions.mirror : directions.original;
  const other = mirrorShown ? directions.original : directions.mirror;
  const { angle } = directions;

  if (shown && isSentStatus(shown.status) && other && isSentStatus(other.status)) {
    return { sent: true, text: t('mobile.logbook.verdictBothWays', { angle }) };
  }
  if (shown && isSentStatus(shown.status)) {
    const when = formatWhen(shown.climbedAt, todayKey, yesterdayKey, t);
    const lead =
      shown.status === 'flash'
        ? t('mobile.logbook.verdictFlash', { angle, when })
        : t('mobile.logbook.verdictSend', { angle, when });
    const tail = mirrorShown ? t('mobile.logbook.otherOriginalNotSent') : t('mobile.logbook.otherMirrorNotSent');
    return { sent: true, text: t('mobile.logbook.verdictWithOther', { lead, tail }) };
  }
  if (other && isSentStatus(other.status)) {
    const when = formatWhen(other.climbedAt, todayKey, yesterdayKey, t);
    const lead = mirrorShown ? t('mobile.logbook.shownMirrorNotSent') : t('mobile.logbook.shownOriginalNotSent');
    const otherFlashed = other.status === 'flash';
    let tail: string;
    if (mirrorShown) {
      tail = otherFlashed
        ? t('mobile.logbook.otherOriginalFlashed', { angle, when })
        : t('mobile.logbook.otherOriginalSent', { angle, when });
    } else {
      tail = otherFlashed
        ? t('mobile.logbook.otherMirrorFlashed', { angle, when })
        : t('mobile.logbook.otherMirrorSent', { angle, when });
    }
    return { sent: false, text: t('mobile.logbook.verdictWithOther', { lead, tail }) };
  }
  return null;
}

/** Where the climber stands on this climb, in one line. */
export const LogbookVerdict = memo(function LogbookVerdict({
  verdict,
  directions,
  todayKey,
  yesterdayKey,
}: LogbookVerdictProps) {
  const { t } = useTranslation('session');

  if (verdict.kind === 'untried') {
    return <LogbookHeadline sent={false} text={t('mobile.logbook.noEntries')} />;
  }

  const byDirection = directions ? directionHeadline(directions, todayKey, yesterdayKey, t) : null;
  if (byDirection) {
    return <LogbookHeadline sent={byDirection.sent} text={byDirection.text} />;
  }

  const when = formatWhen(verdict.climbedAt, todayKey, yesterdayKey, t);
  let headline: string;
  switch (verdict.kind) {
    case 'flash':
      headline = t('mobile.logbook.verdictFlash', { angle: verdict.angle, when });
      break;
    case 'send':
      headline = t('mobile.logbook.verdictSend', { angle: verdict.angle, when });
      break;
    default:
      headline = t('mobile.logbook.verdictAttempt', { angle: verdict.angle, when });
  }

  return <LogbookHeadline sent={verdict.kind !== 'attempt'} text={headline} />;
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  headline: {
    flex: 1,
  },
});
