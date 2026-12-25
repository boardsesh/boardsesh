import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { Attempt } from '../../lib/attempts/types';
import { hapticSelection } from '../../lib/haptics';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';

type Props = {
  context?: string;
  outcome: Attempt['outcome'] | null;
  disabled: boolean;
  onMark: (outcome: Attempt['outcome']) => void;
};

export function OutcomeButtons({ context, outcome, disabled, onMark }: Props) {
  const { t } = useTranslation('video');
  return (
    <View style={styles.row}>
      {(['try', 'send'] as const).map((kind) => {
        const title = kind === 'try' ? t('bulk.attempt') : t('bulk.ascent');
        const selected = kind === outcome;
        const highlight = kind === 'send' && !outcome;
        const foreground = highlight ? colors.onFill : colors.label;
        const ink = selected ? colors.ground : foreground;
        return (
          <PressableSurface
            key={kind}
            accessibilityRole="button"
            accessibilityLabel={[title, context].filter(Boolean).join(', ')}
            testID={'review-' + kind}
            accessibilityState={{ selected }}
            onPress={() => {
              hapticSelection();
              onMark(kind);
            }}
            disabled={disabled}
            style={[styles.button, highlight && styles.send, selected && styles.chosen, disabled && styles.disabled]}
          >
            <Icon name={kind === 'try' ? 'refresh' : 'confirm'} size={21} weight="semibold" color={ink} />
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
    backgroundColor: colors.chromeFill,
  },
  send: { backgroundColor: colors.fill },
  chosen: { backgroundColor: colors.progress },
  disabled: { opacity: 0.55 },
  label: { flexShrink: 1 },
});
