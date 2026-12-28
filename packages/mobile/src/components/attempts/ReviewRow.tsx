import { coverTime, type VideoTrim } from '@boardsesh/video-edit';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { ScanIssue } from '../../lib/attempts/read-ending';
import type { ReadClip } from '../../lib/attempts/review-groups';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { formatClock } from '../video-compare/format-clock';
import { AttemptStill } from './AttemptStill';
import { OutcomeToggle } from './OutcomeToggle';
import { isLargeText, isStackedRow, noteHeight } from './review-metrics';
import { useReviewText } from './review-text';
import { reviewStill } from './review-still';
import { useCloudMarkWords } from './use-cloud-line';

type Props = {
  archive: Archive;
  reading: ReadClip;
  /** What a tap on the label gives. */
  next: Attempt['outcome'];
  trim?: VideoTrim;
  trimAvailable?: boolean;
  scanIssue?: ScanIssue;
  isLast: boolean;
  disabled: boolean;
  onOpen: (id: string) => void;
  onFlip: (reading: ReadClip, outcome: Attempt['outcome']) => void;
};

/** One video: open it, or change what it shows without opening it. */
export const ReviewRow = memo(function ReviewRow({
  archive,
  reading,
  next,
  trim,
  trimAvailable,
  scanIssue,
  isLast,
  disabled,
  onOpen,
  onFlip,
}: Props) {
  const { t } = useTranslation('video');
  const { timeOf } = useReviewText();
  const { width, fontScale } = useWindowDimensions();
  const { clip, outcome, hint } = reading;
  const { id, durationMs, missing, link, version } = clip;
  const time = timeOf(clip);
  const cloud = useCloudMarkWords(archive, id);
  const labels = { send: t('bulk.possibleSend'), check: t('bulk.checkFinish') };
  const issueText =
    scanIssue &&
    {
      cloud: t('bulk.neededCloud'),
      open: t('bulk.openFailed'),
      duration: t('bulk.timingDiffers'),
      access: t('bulk.checkAccess'),
      verification: t('bulk.unverified'),
      unreadable: t('bulk.scanFailed'),
      unknown: t('bulk.scanSkipped'),
    }[scanIssue];
  const hintText = hint && labels[hint];
  const status = cloud ?? issueText;
  // A skipped logbook Send still needs "Check the finish" as well as the reason.
  const extraStatus = hintText && scanIssue ? status : null;
  const clock = formatClock((trim ? trim.endMs - trim.startMs : (reading.playbackMs ?? durationMs)) / 1000);
  let length = clock;
  if (trim) {
    length = t('bulk.trimmedLength', { time: clock });
  } else if (trimAvailable) {
    length = t('bulk.trimAvailable', { time: clock });
  }
  const still = useMemo(() => {
    const source = reviewStill({ id, durationMs, missing, link, version });
    return trim ? { ...source, coverMs: coverTime({ trim, coverAtMs: null }) } : source;
  }, [id, durationMs, missing, link, version, trim]);
  const isLarge = isLargeText(fontScale);
  const isStacked = isStackedRow(width, fontScale);
  // Beside a label from the logbook the check only asks for a look.
  const isQuiet = hint === 'check' && outcome !== null;
  // One of the two fits beside the length, and a label to look at comes before a download.
  const beside = hintText ?? status;
  const hintLine =
    beside && (hintText || !isLarge) ? (
      <Text
        variant="footnote"
        numeric
        emphasized={!!hintText && !isQuiet}
        color={hint === 'send' ? colors.accent : colors.secondaryLabel}
        numberOfLines={isLarge ? undefined : 1}
        style={styles.hint}
      >
        {beside}
      </Text>
    ) : null;
  return (
    <View style={[styles.row, isLast && styles.last, isStacked && styles.stacked]}>
      <PressableSurface
        style={[styles.open, isStacked ? styles.openStacked : styles.openBeside]}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={[time, length, hintText, status, missing && t('attempts.missing')]
          .filter(Boolean)
          .join(', ')}
        accessibilityHint={t('bulk.open')}
        disabled={disabled}
        onPress={() => onOpen(id)}
        testID="review-row"
      >
        <AttemptStill archive={archive} attempt={still} style={styles.still} />
        <View style={[styles.words, extraStatus && !isLarge && styles.compact]}>
          {/* Fits at every size on a 375 point phone. On a smaller one it shrinks before it breaks. */}
          <Text variant="headline" numeric color={colors.label} numberOfLines={1} adjustsFontSizeToFit={isLarge}>
            {time}
          </Text>
          {isLarge ? (
            <>
              <Text variant="footnote" numeric color={colors.secondaryLabel}>
                {status && (!hintText || extraStatus) ? `${clock} · ${status}` : length}
              </Text>
              {hintLine}
            </>
          ) : (
            <View style={[styles.line, { height: noteHeight(fontScale) }]}>
              {/* Words about the trim have no room beside a hint or iCloud. The player and the header still have them. */}
              <Text variant="footnote" numeric color={colors.secondaryLabel} numberOfLines={1}>
                {beside ? `${clock} ·` : length}
              </Text>
              {hintLine}
            </View>
          )}
          {!isLarge && extraStatus ? (
            <Text variant="caption1" color={colors.secondaryLabel} numberOfLines={1}>
              {extraStatus}
            </Text>
          ) : null}
        </View>
      </PressableSurface>
      {missing ? (
        <View style={styles.missing}>
          <Icon name="error" size={18} color={colors.error} />
          <Text variant="subheadline" color={colors.label}>
            {t('attempts.missing')}
          </Text>
        </View>
      ) : (
        <OutcomeToggle
          outcome={outcome}
          context={time}
          next={next}
          disabled={disabled}
          onPress={() => onFlip(reading, next)}
          testID="review-outcome"
        />
      )}
    </View>
  );
});

/** Shared with the row that waits, which is as high as this one. */
export { styles as reviewRowStyles };

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
    backgroundColor: colors.card,
  },
  // A column, because Yoga never wraps a row with one child that can both grow and shrink.
  stacked: { flexDirection: 'column', alignItems: 'flex-end', paddingBottom: spacing[3] },
  last: {
    paddingBottom: spacing[3],
    borderBottomLeftRadius: borderRadius.xl,
    borderBottomRightRadius: borderRadius.xl,
    borderCurve: 'continuous',
  },
  open: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  openBeside: { flex: 1 },
  openStacked: { alignSelf: 'stretch' },
  still: { width: 44, height: 56, borderRadius: borderRadius.md },
  words: { flex: 1, gap: spacing[1] / 2 },
  compact: { gap: 0 },
  // Without room for both, the hint wraps and pushes the clock out of the one line there is.
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'flex-end',
    columnGap: spacing[1],
    overflow: 'hidden',
  },
  hint: { flexShrink: 1 },
  missing: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44 },
});
