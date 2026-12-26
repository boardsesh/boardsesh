import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { Attempt } from '../../lib/attempts/types';
import { hapticSelection } from '../../lib/haptics';
import { borderRadius, spacing } from '../../theme/tokens';
import { ASCENT_STATUS_ICON } from '../ascent-status-icon';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';

type Props = {
  context?: string;
  outcome: Attempt['outcome'] | null;
  /** What the logbook says, while the climber has not answered. */
  suggested?: Attempt['outcome'] | null;
  disabled: boolean;
  onMark: (outcome: Attempt['outcome']) => void;
};

export function OutcomeButtons({ context, outcome, suggested, disabled, onMark }: Props) {
  const { t } = useTranslation('video');
  return (
    <View style={styles.row}>
      {(['try', 'send'] as const).map((kind) => {
        const title = kind === 'try' ? t('bulk.attempt') : t('bulk.ascent');
        const selected = kind === outcome;
        const isSuggested = !outcome && kind === suggested;
        const ink = selected ? colors.ground : colors.label;
        return (
          <PressableSurface
            key={kind}
            accessibilityRole="button"
            accessibilityLabel={[title, isSuggested && t('bulk.suggested'), context].filter(Boolean).join(', ')}
            testID={'review-' + kind}
            accessibilityState={{ selected }}
            onPress={() => {
              hapticSelection();
              onMark(kind);
            }}
            disabled={disabled}
            style={[
              styles.button,
              isSuggested && styles.suggested,
              selected && styles.chosen,
              disabled && styles.disabled,
            ]}
          >
            <Icon
              name={kind === 'try' ? ASCENT_STATUS_ICON.attempt : ASCENT_STATUS_ICON.send}
              size={21}
              weight="semibold"
              color={ink}
            />
            <Text style={styles.label} color={ink} emphasized variant="headline">
              {title}
            </Text>
          </PressableSurface>
        );
      })}
    </View>
  );
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[3] },
  button: {
    flexGrow: 1,
    flexBasis: 130,
    minHeight: 56,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing[2],
    borderRadius: borderRadius.full,
    padding: spacing[2],
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.chromeFill,
  },
  suggested: { borderColor: colors.accent },
  chosen: { backgroundColor: colors.progress },
  disabled: { opacity: 0.55 },
  label: { flexShrink: 1 },
});
