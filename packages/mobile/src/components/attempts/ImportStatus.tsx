import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AccessibilityInfo, ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { retryImport } from '../../lib/attempts/import-job';
import { canRetry, type ImportJob } from '../../lib/attempts/import-job-state';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { useImportText } from './use-import-text';

type Props = { job: ImportJob; onStop: () => void };

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <PressableSurface onPress={onPress} accessibilityLabel={label} style={styles.action}>
      <Text variant="subheadline" emphasized color={colors.label}>
        {label}
      </Text>
    </PressableSurface>
  );
}

/** One row over the review while videos still come in, or when some did not. */
export function ImportStatus({ job, onStop }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { text, detail, failed } = useImportText(job);
  const isDone = job.phase === 'done';
  // Android reads the live region by itself. iOS has none. The count moves too often to say it each time.
  const news = detail ?? (isDone ? text : undefined);
  useEffect(() => {
    if (Platform.OS === 'ios' && news) {
      AccessibilityInfo.announceForAccessibility(news);
    }
  }, [news]);
  return (
    <View style={styles.row} testID="import-status">
      {isDone ? (
        <Icon name={failed ? 'warning' : 'info'} size={20} color={failed ? colors.error : colors.secondaryLabel} />
      ) : (
        <ActivityIndicator color={colors.accent} />
      )}
      <View style={styles.words} accessibilityLiveRegion={isDone || detail ? 'polite' : 'none'}>
        <Text variant="subheadline" numeric color={colors.label}>
          {text}
        </Text>
        {detail ? (
          <Text variant="footnote" color={colors.secondaryLabel}>
            {detail}
          </Text>
        ) : null}
      </View>
      {isDone && job.slots.some(canRetry) ? <Action label={common('actions.retry')} onPress={retryImport} /> : null}
      <Action label={isDone ? t('bulk.arriving.dismiss') : t('bulk.arriving.stop')} onPress={onStop} />
    </View>
  );
}

/** Before the first video is in there is nothing to review yet. */
export function ImportWaiting({ job, onStop }: Props) {
  const { t } = useTranslation('video');
  // Only the phone's own number. Without one the spinner says enough.
  const fraction = job.slots.find(({ state }) => state === 'loading')?.fraction;
  return (
    <View style={styles.waiting}>
      <View style={styles.message}>
        <ImportStatus job={job} onStop={onStop} />
        {fraction ? (
          <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={[styles.bar, { width: `${Math.round(fraction * 100)}%` }]} />
          </View>
        ) : null}
      </View>
      {job.phase === 'done' ? null : (
        <Text variant="subheadline" color={colors.secondaryLabel} style={styles.hint}>
          {t('bulk.arriving.keepsGoing')}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: spacing[3],
    minHeight: 48,
    marginHorizontal: spacing[4],
    paddingLeft: spacing[3],
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 150, paddingVertical: spacing[2], gap: spacing[1] / 2 },
  action: { minHeight: 48, minWidth: 48, justifyContent: 'center', paddingHorizontal: spacing[3] },
  waiting: { flex: 1, justifyContent: 'center', gap: spacing[4] },
  message: { gap: spacing[2] },
  hint: { textAlign: 'center', paddingHorizontal: spacing[6] },
  track: {
    height: 4,
    marginHorizontal: spacing[5],
    borderRadius: borderRadius.full,
    backgroundColor: colors.progressTrack,
    overflow: 'hidden',
  },
  bar: { height: '100%', backgroundColor: colors.progress },
});
