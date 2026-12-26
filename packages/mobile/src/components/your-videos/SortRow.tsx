import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import { ClimbGrade } from './ClimbGrade';
import { SortAnswers } from './SortAnswers';
import type { Outcome, VideoToSort } from './your-video';

export type SortRowProps = {
  video: VideoToSort;
  /** Two round buttons beside the words, or two with a word on them under it. */
  answers: 'round' | 'labelled';
  still: ReactNode;
  onOpen: (id: string) => void;
  onPickClimb: (id: string) => void;
  onConfirmClimb: (id: string) => void;
  onAnswer: (id: string, outcome: Outcome) => void;
};

/** One video that needs an answer. It stays where it is until Save, so nothing moves under a thumb. */
export const SortRow = memo(function SortRow({
  video,
  answers,
  still,
  onOpen,
  onPickClimb,
  onConfirmClimb,
  onAnswer,
}: SortRowProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const { id, climb, isClimbGuessed, when, seconds, guess, answer } = video;
  const line = `${when} · ${formatClock(seconds)}`;
  const isRound = answers === 'round';
  const ask = isClimbGuessed ? (
    <Button
      title={t('bulk.confirm')}
      variant="tonal"
      size="small"
      onPress={() => onConfirmClimb(id)}
      accessibilityLabel={[t('bulk.confirm'), climb?.name].filter(Boolean).join(', ')}
    />
  ) : (
    <SortAnswers
      look={answers}
      answer={answer}
      guess={guess}
      context={climb?.name ?? when}
      onAnswer={(outcome) => onAnswer(id, outcome)}
    />
  );
  return (
    <View style={styles.row}>
      <PressableSurface
        onPress={() => onOpen(id)}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={`${t('bulk.open')}, ${line}`}
        style={isRound ? styles.still : styles.largeStill}
      >
        {still}
      </PressableSurface>
      <View style={styles.beside}>
        <PressableSurface
          onPress={() => (climb ? onOpen(id) : onPickClimb(id))}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={`${climb?.name ?? t('share.title')}, ${line}`}
          style={styles.words}
          testID="sort-row"
        >
          <View style={styles.climb}>
            <Text
              variant="headline"
              color={climb ? systemColors.label : systemColors.accent}
              numberOfLines={2}
              style={styles.name}
            >
              {climb?.name ?? t('share.title')}
            </Text>
            {climb ? <ClimbGrade climb={climb} /> : null}
          </View>
          <Text variant="subheadline" numeric color={systemColors.secondaryLabel}>
            {line}
          </Text>
        </PressableSurface>
        {isRound ? null : <View style={styles.under}>{ask}</View>}
      </View>
      {isRound ? ask : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  still: { width: 44, height: 56 },
  largeStill: { width: 72, height: 92 },
  beside: { flex: 1, minWidth: 0, gap: spacing[2] },
  words: { minHeight: 44, justifyContent: 'center', gap: 2 },
  climb: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing[2] },
  name: { flexShrink: 1 },
  under: { alignItems: 'flex-start' },
});
