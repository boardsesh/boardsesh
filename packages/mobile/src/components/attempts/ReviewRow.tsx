import { coverTime, type VideoTrim } from '@boardsesh/video-edit';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { ReadClip } from '../../lib/attempts/review-groups';
import type { Archive } from '../../lib/attempts/use-archive';
import type { Ending } from '../../lib/attempts/use-ending-scan';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { formatClock } from '../video-compare/format-clock';
import { AttemptStill } from './AttemptStill';
import { OutcomeToggle } from './OutcomeToggle';
import { useReviewText } from './review-text';
import { reviewStill } from './review-still';

type Props = {
  archive: Archive;
  reading: ReadClip;
  ending?: Ending;
  trim?: VideoTrim;
  trimAvailable?: boolean;
  isLast: boolean;
  disabled: boolean;
  onOpen: (id: string) => void;
  onFlip: (reading: ReadClip) => void;
};

/** One video: open it, or change what it shows without opening it. */
export const ReviewRow = memo(function ReviewRow({
  archive,
  reading,
  ending,
  trim,
  trimAvailable,
  isLast,
  disabled,
  onOpen,
  onFlip,
}: Props) {
  const { t } = useTranslation('video');
  const { timeOf } = useReviewText();
  const { width, fontScale } = useWindowDimensions();
  const { clip, outcome } = reading;
  const { id, durationMs, missing, link, version } = clip;
  const time = timeOf(clip);
  const labels = { possible: t('bulk.possibleSend'), check: t('bulk.checkFinish'), replay: t('bulk.watchEnding') };
  const hint = !missing && !clip.outcome && ending ? labels[ending.priority] : null;
  let length = formatClock(durationMs / 1000);
  if (trim) {
    length = t('bulk.trimmedLength', { time: formatClock((trim.endMs - trim.startMs) / 1000) });
  } else if (trimAvailable) {
    length = t('bulk.trimAvailable', { time: length });
  }
  const still = useMemo(() => {
    const source = reviewStill({ id, durationMs, missing, link, version });
    return trim ? { ...source, coverMs: coverTime({ trim, coverAtMs: null }) } : source;
  }, [id, durationMs, missing, link, version, trim]);
  const isStacked = fontScale > 1.3 || width < 350;
  return (
    <View style={[styles.row, isLast && styles.last, isStacked && styles.stacked]}>
      <PressableSurface
        style={styles.open}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={[time, length, hint, missing && t('attempts.missing')].filter(Boolean).join(', ')}
        accessibilityHint={t('bulk.open')}
        disabled={disabled}
        onPress={() => onOpen(id)}
        testID="review-row"
      >
        <AttemptStill archive={archive} attempt={still} style={styles.still} />
        <View style={styles.words}>
          <Text variant="headline" numeric color={colors.label}>
            {time}
          </Text>
          <Text variant="footnote" numeric color={colors.secondaryLabel}>
            {length}
          </Text>
          {hint ? (
            <Text
              variant="footnote"
              emphasized
              color={ending?.priority === 'possible' ? colors.accent : colors.secondaryLabel}
            >
              {hint}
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
          disabled={disabled}
          onPress={() => onFlip(reading)}
          testID="review-outcome"
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
    backgroundColor: colors.card,
  },
  stacked: { flexWrap: 'wrap', paddingBottom: spacing[3] },
  last: {
    paddingBottom: spacing[3],
    borderBottomLeftRadius: borderRadius.xl,
    borderBottomRightRadius: borderRadius.xl,
    borderCurve: 'continuous',
  },
  open: { flexGrow: 1, flexShrink: 1, flexBasis: 150, flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  still: { width: 44, height: 56, borderRadius: borderRadius.md },
  words: { flex: 1, gap: spacing[1] / 2 },
  missing: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44 },
});
