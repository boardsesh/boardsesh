import type { SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Avatar } from '../../Avatar';
import { Icon } from '../../Icon';
import type { IconName } from '../../icon-map';
import { Text } from '../../Text';
import { useResultWords } from '../SessionCoverLines';
import type { WorkoutRepOutcome } from '../workout/types';
import { workoutClimbStatus } from '../workout/workout-summary-format';
import type { ClimberResult } from './session-climb-entries';
import type { ClimbSet } from './session-climb-rows';

const FACE_SIZE = 20;
const MARK_SIZE = 15;
const WORD_GAP = 6;

function useMarks(): Record<WorkoutRepOutcome, { name: IconName; color: ColorValue }> {
  const { brandColors, systemColors } = useTheme();
  return {
    flash: { name: 'flash.fill', color: brandColors.warning },
    send: { name: 'tick.fill', color: brandColors.success },
    attempt: { name: 'circle', color: systemColors.secondaryLabel },
  };
}

/** "3 sends" when they sent it more than once. */
function useRepeats(): (result: ClimberResult) => string | null {
  const { t } = useTranslation('session');
  return ({ sends }) => (sends > 1 ? t('detail.sendsCount', { count: sends }) : null);
}

/** What a screen reader says of every climber on a climb: whose it is, what came of it, and their words. */
export function useSpokenResults(): (
  results: readonly ClimberResult[],
  participantById: ReadonlyMap<string, SessionFeedParticipant> | null,
) => string {
  const { t } = useTranslation('session');
  const wordsOf = useResultWords();
  const repeatsOf = useRepeats();
  return (results, participantById) =>
    results
      .flatMap((result) => [
        participantById &&
          (participantById.get(result.userId)?.displayName?.trim() || t('mobile.climberLogs.unknownClimber')),
        wordsOf(result),
        repeatsOf(result),
        ...result.notes,
      ])
      .filter(Boolean)
      .join(', ');
}

/** A line per climber: who in a crew, what came of it, and under it what they wrote. */
export const ClimbResults = memo(function ClimbResults({
  results,
  participantById,
}: {
  results: readonly ClimberResult[];
  /** Null in a session of one, where a name says nothing. */
  participantById: ReadonlyMap<string, SessionFeedParticipant> | null;
}) {
  return results.map((result) => (
    <ResultLine
      key={result.userId}
      result={result}
      climber={participantById && (participantById.get(result.userId) ?? 'unknown')}
    />
  ));
});

function ResultLine({
  result,
  climber,
}: {
  result: ClimberResult;
  climber: SessionFeedParticipant | 'unknown' | null;
}) {
  const { t } = useTranslation('session');
  const { t: tClimbs } = useTranslation('climbs');
  const mark = useMarks()[result.status];
  const repeats = useRepeats()(result);
  const words =
    result.status === 'flash'
      ? t('mobile.climberLogs.resultFlash')
      : tClimbs('mobile.climbRow.progress.tries', { count: result.attemptCount });
  const person = climber === 'unknown' ? null : climber;
  const name = person?.displayName?.trim();
  return (
    <View>
      <View style={styles.line}>
        {climber ? (
          <>
            {/* No button: lines this close together are too easy to miss. The crew's shelf opens their profiles. */}
            <Avatar uri={person?.avatarUrl} name={name} size={FACE_SIZE} />
            <Text variant="subheadline" numberOfLines={1} style={styles.shrink}>
              {name || t('mobile.climberLogs.unknownClimber')}
            </Text>
          </>
        ) : null}
        <View style={styles.result}>
          <Icon {...mark} size={MARK_SIZE} />
          <Text variant="subheadline" tone="secondary" numeric style={styles.shrink}>
            {[words, repeats].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </View>
      <Notes notes={result.notes} isBesideName={climber !== null} />
    </View>
  );
}

/** In their own words. */
function Notes({ notes, isBesideName = false }: { notes: readonly string[]; isBesideName?: boolean }) {
  const { t } = useTranslation('session');
  return notes.map((note, index) => (
    <Text key={index} variant="subheadline" tone="secondary" style={isBesideName ? styles.besideName : null}>
      {t('mobile.sessionPage.quotedNote', { note })}
    </Text>
  ));
}

/** One set of a 4x4: a mark per rep, and how many of them were sent. */
export function ClimbSetLine({
  set: { number, repsPerSet, climb },
  notes = NO_NOTES,
}: {
  set: ClimbSet;
  notes?: readonly string[];
}) {
  const { t } = useTranslation('session');
  const marks = useMarks();
  return (
    <View>
      <View style={[styles.line, styles.set]}>
        <Text variant="subheadline">{t('workout.setLabel', { number })}</Text>
        <View style={styles.reps}>
          {climb.reps.map((rep, index) => (
            // Reps keep their place: the index is what they are.
            <Icon key={index} {...marks[rep]} size={MARK_SIZE} />
          ))}
        </View>
        <Text variant="subheadline" tone="secondary" numeric>
          {workoutClimbStatus(climb, repsPerSet, t).text}
        </Text>
      </View>
      <Notes notes={notes} />
    </View>
  );
}
const NO_NOTES: readonly string[] = [];

const styles = StyleSheet.create({
  // In large text, or beside two stills, what came of it goes under the name.
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: WORD_GAP, rowGap: 2 },
  set: { columnGap: spacing[2] },
  result: { flexDirection: 'row', alignItems: 'center', gap: WORD_GAP, flexShrink: 1 },
  reps: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, flexShrink: 1 },
  shrink: { flexShrink: 1 },
  besideName: { marginStart: FACE_SIZE + WORD_GAP },
});
