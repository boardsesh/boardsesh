import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ASCENT_STATUS_ICON } from '../ascent-status-icon';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { CompareText } from '../video-compare/CompareText';
import type { Outcome } from './your-video';

type SortAnswersProps = {
  /** What the climber said. */
  answer: Outcome | null;
  /** What the logbook says, while they have said nothing. */
  guess: Outcome | null;
  /** Which video, for a screen reader. */
  context?: string;
  /** Nothing to answer about, or one is being saved. */
  disabled?: boolean;
  onAnswer: (outcome: Outcome) => void;
};

/** Attempt or Send. A dashed line is a guess from the logbook, and a filled one is the climber's own answer. */
export const SortAnswers = memo(function SortAnswers({
  answer,
  guess,
  context,
  disabled = false,
  onAnswer,
}: SortAnswersProps) {
  const { t } = useTranslation('video');
  const { systemColors, brandColors, m3 } = useTheme();
  return (
    <View style={styles.row}>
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
            accessibilityState={{ selected: isChosen, disabled }}
            disabled={disabled}
            testID={`sort-${outcome}`}
            style={[
              styles.answer,
              { backgroundColor: isChosen ? tint : systemColors.fill, borderColor: isGuess ? tint : 'transparent' },
              isGuess ? styles.guess : null,
              disabled ? styles.disabled : null,
            ]}
          >
            <Icon
              name={outcome === 'send' ? ASCENT_STATUS_ICON.send : ASCENT_STATUS_ICON.attempt}
              size={22}
              weight="semibold"
              color={ink}
            />
            <CompareText
              variant="headline"
              emphasized
              color={ink}
              numberOfLines={1}
              adjustsFontSizeToFit
              style={styles.name}
            >
              {name}
            </CompareText>
          </PressableSurface>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignSelf: 'stretch', gap: spacing[2] },
  answer: {
    flex: 1,
    minHeight: 56,
    paddingHorizontal: spacing[3],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    borderWidth: 2,
    borderRadius: borderRadius.full,
  },
  guess: { borderStyle: 'dashed', backgroundColor: 'transparent' },
  name: { flexShrink: 1 },
  disabled: { opacity: 0.55 },
});
