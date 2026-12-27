import { brandColorsDark } from '@boardsesh/velvet-tokens';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import type { Attempt } from '../../lib/attempts/types';
import { borderRadius, spacing } from '../../theme/tokens';
import { ASCENT_STATUS_ICON } from '../ascent-status-icon';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';

type Props = {
  outcome: Attempt['outcome'] | null;
  /** Which video this is about, for a screen reader. */
  context: string;
  /** What a tap makes of it. */
  next: Attempt['outcome'];
  disabled: boolean;
  onPress: () => void;
  testID?: string;
};

/** What a video shows, and one tap changes it. */
export function OutcomeToggle({ outcome, context, next, disabled, onPress, testID }: Props) {
  const { t } = useTranslation('video');
  const verdict = outcome === 'send' ? t('bulk.ascent') : t('bulk.attempt');
  const label = outcome ? verdict : t('bulk.unreviewed');
  return (
    <PressableSurface
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${context}`}
      accessibilityHint={next === 'send' ? t('bulk.flipToSend') : t('bulk.flipToAttempt')}
      disabled={disabled}
      feedback="opacity"
      onPress={onPress}
      testID={testID}
      style={[styles.pill, outcome ? styles.answered : styles.open]}
    >
      {outcome ? (
        <Icon
          name={outcome === 'send' ? ASCENT_STATUS_ICON.send : ASCENT_STATUS_ICON.attempt}
          size={18}
          color={outcome === 'send' ? brandColorsDark.success : colors.secondaryLabel}
        />
      ) : null}
      <Text
        variant="subheadline"
        emphasized={!!outcome}
        color={outcome ? colors.label : colors.secondaryLabel}
        style={styles.label}
      >
        {label}
      </Text>
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  pill: {
    maxWidth: '100%',
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1],
    paddingHorizontal: spacing[3],
    borderRadius: borderRadius.full,
    borderWidth: 1,
  },
  label: { flexShrink: 1 },
  answered: { backgroundColor: colors.chromeFill, borderColor: 'transparent' },
  open: { borderColor: colors.quiet, borderStyle: 'dashed' },
});
