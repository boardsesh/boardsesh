import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { LedgerDay } from '@boardsesh/profile-stats';
import { Text } from '../../Text';
import { LogbookEntryRow } from '../LogbookEntryRow';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

type LogbookDayProps = {
  day: LedgerDay<LogbookEntry>;
  /** "Today", "Yesterday" or a date, resolved by the caller. */
  dayLabel: string;
  showMirrorTag: boolean;
  /**
   * Prints the day's try count beside the day. Callers pass true only when the
   * angle has more than one day: with a single day the count repeats the
   * angle's own line.
   */
  showDayTries: boolean;
  /** The climb's board; see `LogbookEntryRow`. */
  boardName?: string | null;
};

/** One day on the climb: the day as a bold line, then that day's logs as words. */
export const LogbookDay = memo(function LogbookDay({
  day,
  dayLabel,
  showMirrorTag,
  showDayTries,
  boardName,
}: LogbookDayProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();

  const triesLabel = showDayTries ? t('mobile.logbook.tries', { count: day.totalTries }) : null;

  return (
    <View testID="logbook-day">
      <View accessible accessibilityLabel={triesLabel ? `${dayLabel}, ${triesLabel}` : dayLabel} style={styles.header}>
        <Text emphasized variant="footnote">
          {dayLabel}
        </Text>
        {triesLabel ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {triesLabel}
          </Text>
        ) : null}
      </View>
      {day.entries.map((entry) => (
        <LogbookEntryRow key={entry.uuid} entry={entry} showMirrorTag={showMirrorTag} boardName={boardName} />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    // Wraps at accessibility type sizes instead of squeezing the count off.
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: spacing[2],
  },
});
