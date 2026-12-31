import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { parseTickTime } from '@boardsesh/profile-stats';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { LogbookNote, LogbookNoteGap } from './logbook/LogbookNotePrompt';
import { formatNoteQuestion } from './logbook/log-lines';
import { canWriteNote, logStatus, noteText } from './logbook/logbook-note';
import { formatResultAtAngle } from './logbook/project-lines';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { useViewportExposure } from '../../lib/offline-nudges/use-viewport-exposure';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

export type LogbookEntryRowProps = {
  entry: LogbookEntry;
  showMirrorTag: boolean;
  /** The climb's board, so the grade reads on that board's scale (MoonBoard's 6A is V2). */
  boardName?: string | null;
  /** "Day 14". Spoken only: the day beside the log prints it. Null while the number is not certain. */
  dayNumberLabel: string | null;
  /** "Today", "Yesterday" or a date. */
  dayLabel: string;
  /** Prints the date on this log's line: the first log of the day does. */
  leadsDay: boolean;
  /** Asks for this log's note with its question. Every other log without one has a quiet action. */
  asksForNote: boolean;
  onWriteNote: (entry: LogbookEntry) => void;
  onNotePromptSeen: (entry: LogbookEntry) => void;
  /** The videos on this log, or null. `about` is the result and the day, for a screen reader. */
  renderVideos?: (entry: LogbookEntry, about: string) => ReactNode;
};

// Time of day only: the day's first line already names the day.
// Hoisted so every row shares one cache lookup key instead of allocating a
// fresh options object per call (#3155). Note: the cache in
// intl-formatter-cache.ts keys only on (locale, options), not on the
// process's TZ — a formatter built under one TZ stays cached for that key
// even if TZ later changes, which is fine at runtime (TZ is fixed for the
// life of the app) but means tests exercising more than one TZ against this
// cache must call `vi.resetModules()` between them.
const CLIMBED_AT_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = {
  hour: 'numeric',
  minute: '2-digit',
};

// `entry.climbed_at` is a naive `boardsesh_ticks.climbed_at` string with no
// `Z`/offset (see @boardsesh/profile-stats/format-tick-time). Parsing it with
// a bare `new Date(iso)` gets it interpreted as browser/device-local time
// instead of UTC, which silently displays the raw UTC digits as if they were
// already local (#3569). `parseTickTime` recovers the true UTC instant and
// converts it to local before we ever hand a `Date` to `Intl.DateTimeFormat`.
function formatClimbedAt(iso: string): string {
  if (!iso) {
    return iso;
  }
  const date = parseTickTime(iso).toDate();
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return getCachedDateTimeFormat(undefined, CLIMBED_AT_FORMAT_OPTIONS).format(date);
}

/** The question under the newest log. A component of its own, so only this row measures itself. */
function LogbookNoteQuestion({
  entry,
  onWriteNote,
  onNotePromptSeen,
}: Pick<LogbookEntryRowProps, 'entry' | 'onWriteNote' | 'onNotePromptSeen'>) {
  const { t } = useTranslation('session');
  const reportSeen = useCallback(() => onNotePromptSeen(entry), [onNotePromptSeen, entry]);
  const { viewRef, onLayout } = useViewportExposure(true, reportSeen);
  const answer = useCallback(() => {
    // A tap is proof enough that the question was on screen.
    reportSeen();
    onWriteNote(entry);
  }, [reportSeen, onWriteNote, entry]);
  return (
    <LogbookNoteGap
      question={formatNoteQuestion(logStatus(entry), t)}
      onPress={answer}
      viewRef={viewRef}
      onLayout={onLayout}
    />
  );
}

/**
 * One of the climber's own logs in the full logbook: the result and its angle
 * ("Sent in 3 at 40°"), then in grey the grade they gave, their stars, the
 * mirror tag and the time, then the note or a way to write one. The result is
 * text, never a colour or a glyph, so the row reads the same in any theme.
 */
export const LogbookEntryRow = memo(function LogbookEntryRow({
  entry,
  showMirrorTag,
  boardName,
  dayNumberLabel,
  dayLabel,
  leadsDay,
  asksForNote,
  onWriteNote,
  onNotePromptSeen,
  renderVideos,
}: LogbookEntryRowProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const { formatGradeByDifficultyId } = useGradeFormat();

  const result = formatResultAtAngle(entry, t);
  const note = noteText(entry);
  const editable = canWriteNote(entry);
  const writeNote = useCallback(() => onWriteNote(entry), [onWriteNote, entry]);

  const climbedAtLabel = useMemo(() => formatClimbedAt(entry.climbed_at), [entry.climbed_at]);

  const grade = formatGradeByDifficultyId(entry.difficulty, boardName);
  // The effective quality, so a Kilter-pulled tick (no per-tick quality)
  // surfaces the climber's own synced star rating. Sends only: a try that did
  // not go carries no rating.
  const quality = logStatus(entry) === 'attempt' ? null : (entry.effectiveQuality ?? entry.quality);
  const stars = quality != null && quality > 0 ? quality : null;
  let mirrorTag: string | null = null;
  if (showMirrorTag) {
    mirrorTag = entry.is_mirror ? t('mobile.logbook.mirroredTag') : t('mobile.logbook.originalTag');
  }

  const details = [grade, stars === null ? null : `${stars}★`, mirrorTag, climbedAtLabel]
    .filter((detail) => Boolean(detail))
    .join(' · ');
  const accessibilityLabel = [
    leadsDay ? dayNumberLabel : null,
    dayLabel,
    result,
    grade,
    stars === null ? null : t('mobile.logbook.starsA11y', { count: stars }),
    mirrorTag,
    climbedAtLabel,
  ]
    .filter((part) => Boolean(part))
    .join(', ');

  return (
    <View style={styles.container}>
      <View accessible accessibilityLabel={accessibilityLabel} style={styles.line}>
        <Text emphasized variant="subheadline" style={styles.result}>
          {result}
        </Text>
        {leadsDay ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.trailing}>
            {dayLabel}
          </Text>
        ) : null}
      </View>
      <View style={styles.line}>
        {/* Spoken with the line above. */}
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.result}>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {details}
          </Text>
        </View>
        {note === null && editable && !asksForNote ? (
          <View style={styles.trailing}>
            <TextAction
              testID="logbook-add-note"
              label={t('mobile.logbook.note.add')}
              accessibilityLabel={`${t('mobile.logbook.note.add')}, ${result}, ${dayLabel}`}
              onPress={writeNote}
            />
          </View>
        ) : null}
      </View>
      {note === null ? null : <LogbookNote whole note={note} onPress={editable ? writeNote : undefined} />}
      {renderVideos?.(entry, `${result}, ${dayLabel}`)}
      {asksForNote ? (
        <View style={styles.question}>
          <LogbookNoteQuestion entry={entry} onWriteNote={onWriteNote} onNotePromptSeen={onNotePromptSeen} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: 2,
  },
  // Wraps at large text sizes and in longer languages: the date or the action
  // then takes a line of its own, still at the trailing edge.
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    // Baseline measurement can mutate a sealed time paragraph in Fabric (#9301).
    alignItems: 'center',
    columnGap: spacing[2],
    rowGap: 2,
  },
  result: {
    flexShrink: 1,
  },
  trailing: {
    marginLeft: 'auto',
  },
  question: {
    paddingTop: spacing[2],
  },
});
