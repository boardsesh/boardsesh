import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { TimelineDay } from '@boardsesh/profile-stats';
import { COUNT_BADGE_MAX_FONT_SCALE } from '../../count-badge-style';
import { readableTextColor } from '../../grade/grade-chip-colors';
import { Text } from '../../Text';
import { LogbookEntryRow, type LogbookEntryRowProps } from '../LogbookEntryRow';
import { LOGBOOK_GUTTER } from './logbook-gutter';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';

type LogbookDayProps = Pick<
  LogbookEntryRowProps,
  'boardName' | 'dayLabel' | 'onNotePromptSeen' | 'onWriteNote' | 'renderVideos' | 'showMirrorTag'
> & {
  day: TimelineDay<LogbookEntry>;
  /** False until the whole history is here: the number could still change. */
  numbered: boolean;
  /** The one log whose note is asked for, or null. */
  promptUuid: string | null;
  /** Large text: the day's number goes over its logs, not beside them. */
  stacked: boolean;
};

/** One day on the climb: its number, then that day's logs, newest first. */
export const LogbookDay = memo(function LogbookDay({
  day,
  dayLabel,
  numbered,
  promptUuid,
  stacked,
  showMirrorTag,
  boardName,
  onWriteNote,
  onNotePromptSeen,
  renderVideos,
}: LogbookDayProps) {
  const { t } = useTranslation('session');
  const { brandColors, systemColors } = useTheme();
  const dayNumberLabel = numbered ? t('mobile.logbook.project.dayNumber', { day: day.dayNumber }) : null;

  const renderNumber = () => {
    if (stacked) {
      return dayNumberLabel === null ? null : (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {dayNumberLabel}
        </Text>
      );
    }
    const backgroundColor = day.sent ? brandColors.success : systemColors.fill;
    if (!numbered) {
      return (
        <View style={styles.unnumbered}>
          <View style={[styles.dot, { backgroundColor }]} />
        </View>
      );
    }
    return (
      <View style={[styles.number, { backgroundColor }]}>
        <Text
          emphasized
          numeric
          variant="subheadline"
          maxFontSizeMultiplier={COUNT_BADGE_MAX_FONT_SCALE}
          color={day.sent ? readableTextColor(brandColors.success) : systemColors.label}
        >
          {day.dayNumber}
        </Text>
      </View>
    );
  };

  return (
    <View testID="logbook-day" style={stacked ? styles.stacked : styles.beside}>
      {/* The first log says the day's number, so a screen reader hears it once. */}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {renderNumber()}
      </View>
      <View style={stacked ? styles.logs : [styles.logs, styles.logsBeside]}>
        {day.entries.map((entry, index) => (
          <LogbookEntryRow
            key={entry.uuid}
            entry={entry}
            showMirrorTag={showMirrorTag}
            boardName={boardName}
            dayNumberLabel={dayNumberLabel}
            dayLabel={dayLabel}
            leadsDay={index === 0}
            asksForNote={entry.uuid === promptUuid}
            onWriteNote={onWriteNote}
            onNotePromptSeen={onNotePromptSeen}
            renderVideos={renderVideos}
          />
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  beside: {
    flexDirection: 'row',
    gap: spacing[3],
    paddingVertical: spacing[3],
  },
  stacked: {
    gap: 2,
    paddingVertical: spacing[3],
  },
  number: {
    alignItems: 'center',
    justifyContent: 'center',
    width: LOGBOOK_GUTTER,
    height: LOGBOOK_GUTTER,
    borderRadius: borderRadius.full,
  },
  // The number's own room, so the logs stay put when it arrives.
  unnumbered: {
    alignItems: 'center',
    width: LOGBOOK_GUTTER,
    paddingTop: 5,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: borderRadius.full,
  },
  // Room for the 44pt target of "Add a note" between two logs of one day.
  logs: {
    gap: spacing[4],
  },
  logsBeside: {
    flex: 1,
  },
});
