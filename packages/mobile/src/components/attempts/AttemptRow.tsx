import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { Archive } from '../../lib/attempts/use-archive';
import type { Attempt } from '../../lib/attempts/types';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { useIsPosted } from '../climb-videos/use-post-fates';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import { storageLabel } from './AttemptEntry';
import { AttemptStill } from './AttemptStill';
import { attemptDate } from './attempt-view';

type Props = {
  archive: Archive;
  attempt: Attempt;
  checked: boolean;
  onToggle: (clip: Attempt) => void;
  onWatch: (clip: Attempt) => void;
};

export const AttemptRow = memo(function AttemptRow({ archive, attempt, checked, onToggle, onWatch }: Props) {
  const { t, i18n } = useTranslation('video');
  const { systemColors, brandColors } = useTheme();
  const isPosted = useIsPosted([attempt.postId]);
  const sent = attempt.outcome === 'send';
  const title = sent ? t('attempts.sent') : t('attempts.try', { number: attempt.attemptNumber });
  const name = [title, t('compare.angle', { angle: attempt.angle }), attempt.isMirror && t('attempts.mirror')]
    .filter(Boolean)
    .join(' · ');
  const when = attemptDate(attempt.recordedAt, i18n.language);
  const detail = [
    formatClock((attempt.endMs - attempt.startMs) / 1000),
    storageLabel(attempt, isPosted, t),
    attempt.tickUuid ? t('attempts.linked') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const label = [name, when, detail].join(', ');
  return (
    <View style={[styles.row, { borderBottomColor: systemColors.separator }]}>
      <PressableSurface
        onPress={() => onWatch(attempt)}
        style={styles.open}
        feedback="opacity"
        accessibilityLabel={t('attempts.watch', { label })}
        testID="attempt-watch"
      >
        <AttemptStill archive={archive} attempt={attempt} />
        <View style={styles.words}>
          <Text variant="headline" color={sent ? brandColors.success : systemColors.label}>
            {name}
          </Text>
          <Text variant="subheadline">{when}</Text>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {detail}
          </Text>
        </View>
      </PressableSurface>
      <PressableSurface
        onPress={() => onToggle(attempt)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel={t('attempts.select', { label })}
        style={styles.check}
        testID="attempt-select"
      >
        <Icon
          name={checked ? 'tick.fill' : 'circle'}
          size={26}
          color={checked ? brandColors.primary : systemColors.secondaryLabel}
        />
      </PressableSurface>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  open: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[3] },
  words: { flex: 1, gap: spacing[1] },
  check: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
