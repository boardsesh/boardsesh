import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { retryImport } from '../../lib/attempts/import-job';
import { canRetry, type ImportJob } from '../../lib/attempts/import-job-state';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors as colors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { statusSlotHeight } from './review-metrics';
import { useImportText } from './use-import-text';

type Props = {
  job: ImportJob;
  onStop: () => void;
  /** Beside a video, which needs the room. */
  isBrief?: boolean;
};

/** The most of the screen that the row takes. The video beside it has the rest, and longer words scroll. */
const MOST = 0.26;

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <PressableSurface onPress={onPress} accessibilityLabel={label} style={styles.action}>
      <CompareText variant="subheadline" emphasized color={colors.label}>
        {label}
      </CompareText>
    </PressableSurface>
  );
}

/**
 * One row over the review while videos are copied, with Stop, and when some did not come in. Stop fits beside
 * the words. Try again and Dismiss do not in every language, so they go under them. `useSpokenImport` says it out loud.
 */
export function ImportStatus({ job, onStop, isBrief }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { height, fontScale } = useWindowDimensions();
  const { text, detail, failed } = useImportText(job, isBrief);
  const isDone = job.phase === 'done';
  // Only the phone's own number, for one long video that comes from iCloud.
  const fraction = job.slots.find(({ state }) => state === 'loading')?.fraction;
  const stop = <Action label={isDone ? t('bulk.arriving.dismiss') : t('bulk.arriving.stop')} onPress={onStop} />;
  return (
    <View style={[styles.row, { maxHeight: Math.round(height * MOST) }]} testID="import-status">
      {/* Over the list it takes the place of the line about the review, so it is at least as high. */}
      <View style={[styles.news, !isBrief && { minHeight: statusSlotHeight(fontScale) }]}>
        <View style={styles.sign}>
          {isDone ? (
            <Icon name={failed ? 'warning' : 'info'} size={20} color={failed ? colors.error : colors.secondaryLabel} />
          ) : (
            <ActivityIndicator color={colors.accent} />
          )}
        </View>
        <ScrollView
          alwaysBounceVertical={false}
          style={styles.words}
          contentContainerStyle={[styles.lines, isDone ? styles.whole : null]}
        >
          <CompareText variant="subheadline" numeric color={colors.label}>
            {text}
          </CompareText>
          {detail ? (
            <CompareText variant="footnote" color={colors.secondaryLabel}>
              {detail}
            </CompareText>
          ) : null}
        </ScrollView>
        {isDone ? null : stop}
      </View>
      {isDone ? (
        <View style={styles.actions} testID="import-actions">
          {job.slots.some(canRetry) ? <Action label={common('actions.retry')} onPress={retryImport} /> : null}
          {stop}
        </View>
      ) : null}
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
    minHeight: 48,
    marginHorizontal: spacing[4],
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  // The words give way, and never the buttons.
  news: { flexShrink: 1, flexDirection: 'row', columnGap: spacing[3], paddingLeft: spacing[3] },
  sign: { justifyContent: 'center' },
  words: { flex: 1 },
  lines: { flexGrow: 1, justifyContent: 'center', paddingVertical: spacing[2], gap: spacing[1] / 2 },
  // A button brings its own air on the right.
  whole: { paddingRight: spacing[3] },
  actions: { flexShrink: 0, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' },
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
