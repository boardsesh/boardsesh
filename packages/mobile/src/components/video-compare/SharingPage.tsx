import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { announceQueued } from '../../lib/announce-queued';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import type { Comparison } from '../../lib/video-compare/comparison';
import { borderRadius, spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareExportPage } from './CompareExportPage';
import { ComparePage } from './ComparePage';
import type { CompareTopBarProps } from './CompareTopBar';
import { CompareText } from './CompareText';
import { formatClock } from './format-clock';
import type { StandingPictures } from './make-shared-video';
import { ShareArt } from './ShareArt';
import type { MakingVideo } from './use-share-comparison';

export type SharingPageProps = Omit<CompareTopBarProps, 'menu' | 'share'> & {
  comparison: Pick<Comparison, 'owner' | 'id' | 'videos'>;
  making: MakingVideo;
  percent: number;
  onStanding: (pictures: StandingPictures) => void;
  onCancel: () => void;
};

/** In place of the videos while one is made of them. */
export function SharingPage(props: SharingPageProps) {
  return isLongTasksOn() ? <CompareExportPage {...props} /> : <MakingPage {...props} />;
}

function MakingPage({ comparison: _comparison, making, percent, onStanding, onCancel, ...bar }: SharingPageProps) {
  const { t } = useTranslation('video');
  const { plan, words, go } = making;
  // iOS stops the work when the phone locks.
  useKeepAwakeWhile(true, 'compare-share');
  const heading = t('compareShare.making');
  useEffect(() => announceQueued(heading), [heading]);
  return (
    <ComparePage {...bar} menu={[]} onCancel={onCancel}>
      <View style={styles.card}>
        <CompareText variant="headline" color={storyColors.label} style={styles.words}>
          {heading}
        </CompareText>
        <CompareText variant="subheadline" color={storyColors.secondaryLabel} style={styles.words}>
          {t('compareShare.makingNote', {
            mode: words.mode === 'split' ? t('compare.split') : t('compare.ghost'),
            length: formatClock(plan.seconds),
          })}
        </CompareText>
        <View
          style={styles.row}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={heading}
          accessibilityValue={{ min: 0, max: 100, now: percent }}
        >
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${percent}%` }]} />
          </View>
          <CompareText variant="subheadline" numeric color={storyColors.label} style={styles.percent}>
            {t('compare.fadeValue', { percent })}
          </CompareText>
        </View>
      </View>
      <ShareArt key={go} words={words} onStanding={onStanding} />
    </ComparePage>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%', maxWidth: 360, gap: spacing[4] },
  words: { textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  track: {
    flex: 1,
    height: 6,
    borderRadius: borderRadius.full,
    overflow: 'hidden',
    backgroundColor: storyColors.progressTrack,
  },
  fill: { height: '100%', borderRadius: borderRadius.full, backgroundColor: storyColors.fill },
  percent: { minWidth: 48, textAlign: 'right' },
});
