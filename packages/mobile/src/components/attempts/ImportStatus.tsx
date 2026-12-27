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

/** One row over the review while videos are copied, with Stop, and when some did not come in. */
export function ImportStatus({ job, onStop }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { text, detail, failed } = useImportText(job);
  const isDone = job.phase === 'done';
  // Only the phone's own number, for one long video that comes from iCloud.
  const fraction = job.slots.find(({ state }) => state === 'loading')?.fraction;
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
      {fraction ? (
        <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[styles.copied, { width: `${Math.round(fraction * 100)}%` }]} />
        </View>
      ) : null}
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
  // Over the edge of the row, so nothing moves when it comes and goes.
  track: {
    position: 'absolute',
    left: spacing[3],
    right: spacing[3],
    bottom: 0,
    height: 4,
    borderRadius: borderRadius.full,
    backgroundColor: colors.progressTrack,
    overflow: 'hidden',
  },
  copied: { height: '100%', backgroundColor: colors.progress },
  action: { minHeight: 48, minWidth: 48, justifyContent: 'center', paddingHorizontal: spacing[3] },
});
