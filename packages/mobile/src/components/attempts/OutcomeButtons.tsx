import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { Attempt } from '../../lib/attempts/types';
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
        const ink = selected ? colors.onFill : colors.label;
        return (
          <PressableSurface
            key={kind}
            accessibilityRole="button"
            accessibilityLabel={[title, context].filter(Boolean).join(', ')}
            testID={'review-' + kind}
            accessibilityState={{ selected }}
            onPress={() => onMark(kind)}
            disabled={disabled}
            style={[
              styles.button,
              {
                backgroundColor: selected ? colors.fill : colors.wash,
                borderColor: selected ? colors.accent : colors.quiet,
              },
            ]}
          >
            <Icon name={kind === 'try' ? 'ascent.attempt' : 'tick'} size={22} color={selected ? ink : colors.accent} />
            <Text style={styles.label} color={ink} variant="headline">
              {title}
            </Text>
          </PressableSurface>
        );
      })}
    </View>
  );
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  button: {
    flexGrow: 1,
    flexBasis: 136,
    minHeight: 56,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing[2],
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    padding: spacing[2],
  },
  label: { flexShrink: 1 },
});
