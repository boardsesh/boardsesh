import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ASCENT_STATUS_ICON } from '../ascent-status-icon';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import type { Outcome } from './your-video';

/** `round` at the end of a row, `labelled` under its words, `wide` under a video. */
export type AnswersLook = 'round' | 'labelled' | 'wide';

type SortAnswersProps = {
  look: AnswersLook;
  answer: Outcome | null;
  guess: Outcome | null;
  /** Which video, for a screen reader in a list of them. */
  context?: string;
  onAnswer: (outcome: Outcome) => void;
};

/** Attempt or Send. A dashed line is a guess from the logbook, and a filled one is the climber's own answer. */
export const SortAnswers = memo(function SortAnswers({ look, answer, guess, context, onAnswer }: SortAnswersProps) {
  const { t } = useTranslation('video');
  const { systemColors, brandColors, m3 } = useTheme();
  return (
    <View style={[styles.row, look === 'round' ? null : styles.even]}>
      {(['try', 'send'] as const).map((outcome) => {
        const name = outcome === 'send' ? t('bulk.ascent') : t('bulk.attempt');
        const tint = outcome === 'send' ? brandColors.success : m3.onSurface;
        const isChosen = answer === outcome;
        const isGuess = answer === null && guess === outcome;
        const outline = isGuess ? tint : systemColors.label;
        const ink = isChosen ? m3.surface : outline;
        return (
          <PressableSurface
            key={outcome}
            onPress={() => {
              hapticSelection();
              onAnswer(outcome);
            }}
            accessibilityRole="button"
            accessibilityLabel={[name, isGuess && t('bulk.suggested'), context].filter(Boolean).join(', ')}
            accessibilityState={{ selected: isChosen }}
            testID={`sort-${outcome}`}
            style={[
              styles.answer,
              styles[look],
              { backgroundColor: isChosen ? tint : systemColors.fill, borderColor: isGuess ? tint : 'transparent' },
              isGuess ? styles.guess : null,
            ]}
          >
            <Icon
              name={outcome === 'send' ? ASCENT_STATUS_ICON.send : ASCENT_STATUS_ICON.attempt}
              size={look === 'labelled' ? 18 : 22}
              weight="semibold"
              color={ink}
            />
            {look === 'round' ? null : (
              <Text
                variant={look === 'wide' ? 'headline' : 'subheadline'}
                emphasized
                color={ink}
                numberOfLines={1}
                style={styles.name}
              >
                {name}
              </Text>
            )}
          </PressableSurface>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing[2] },
  even: { alignSelf: 'stretch' },
  answer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    borderWidth: 2,
    borderRadius: borderRadius.full,
  },
  round: { width: 44, height: 44 },
  labelled: { flex: 1, minHeight: 44, paddingHorizontal: spacing[2] },
  wide: { flex: 1, minHeight: 56, paddingHorizontal: spacing[3] },
  guess: { borderStyle: 'dashed', backgroundColor: 'transparent' },
  name: { flexShrink: 1 },
});
