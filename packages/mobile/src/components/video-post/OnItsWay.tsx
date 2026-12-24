import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { reelObstacle } from '../../lib/video-post/reel-plan';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { CardActionRow } from '../CardActionRow';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import { PostPage } from './PostPage';
import { ReelRows, type ReelRowsProps } from './ReelRows';
import type { SentWords } from './use-sent-words';
import type { VideoPostTarget } from './video-post-target';

/** From here on the words need the whole width, so they go under the video. */
const STACK_FROM_SCALE = 1.5;

export type OnItsWayProps = ReelRowsProps & {
  target: VideoPostTarget;
  words: SentWords;
  /** The cover, in a `VideoFrame`. */
  still: ReactNode;
  /** While mobile data keeps it waiting: how big it is, and whether they already said to wait for Wi-Fi. */
  mobileData: { size: string; waits: boolean } | null;
  /** What can be done about a video that did not make it. Null while there is nothing wrong. */
  failed: { canTryAgain: boolean } | null;
  onUseMobileData: () => void;
  onWaitForWifi: () => void;
  onTryAgain: () => void;
  onRemove: () => void;
  onClose: () => void;
};

/** After Post: where the video is, and Instagram. The video goes on without this screen. */
export function OnItsWay({
  target,
  words,
  still,
  mobileData,
  failed,
  onUseMobileData,
  onWaitForWifi,
  onTryAgain,
  onRemove,
  onClose,
  ...rows
}: OnItsWayProps) {
  const { t } = useTranslation('video');
  const { systemColors, brandColors } = useTheme();
  const { formatGrade } = useGradeFormat();
  const isStacked = useWindowDimensions().fontScale >= STACK_FROM_SCALE;
  const { climb, difficulty } = target;
  const { reel } = rows;
  const showsShare = reelObstacle(reel.state, reel.plan) === null && !reel.hasOpened;
  return (
    <PostPage
      bar={{
        title: words.title,
        leading: { kind: 'close', onPress: onClose },
        trailing: showsShare
          ? {
              kind: 'send',
              label: t('sent.share'),
              prominent: true,
              loading: reel.isSharing,
              onPress: reel.share,
            }
          : undefined,
      }}
    >
      <View style={isStacked ? styles.stacked : styles.beside}>
        <View style={styles.still}>{still}</View>
        <View style={isStacked ? undefined : styles.words}>
          <Text variant="headline" color={storyColors.label} numberOfLines={isStacked ? undefined : 2}>
            {climb.name}
          </Text>
          <Text variant="subheadline" color={storyColors.secondaryLabel}>
            {climbLine({ ...climb, difficulty }, formatGrade, t)}
          </Text>
          <Text
            variant="body"
            color={failed ? brandColors.error : storyColors.label}
            style={styles.line}
            testID="post-status"
          >
            {words.line}
          </Text>
          {words.note ? (
            <Text variant="footnote" color={storyColors.secondaryLabel}>
              {words.note}
            </Text>
          ) : null}
        </View>
      </View>
      {mobileData ? (
        <CardActionRow
          leading={
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {t('sent.askBody', { size: mobileData.size })}
            </Text>
          }
          leadingKey={mobileData.size}
          secondary={
            // Once they chose to wait, only the other answer is left to give.
            mobileData.waits
              ? undefined
              : { title: t('sent.waitForWifi'), onPress: onWaitForWifi, variant: 'text', size: 'small' }
          }
          primary={{ title: t('sent.postNow'), onPress: onUseMobileData, variant: 'tonal', size: 'small' }}
        />
      ) : null}
      {failed ? (
        <>
          <InsetGroupedList>
            {failed.canTryAgain ? (
              <InsetGroupedActionRow icon="refresh" label={t('sent.tryAgain')} onPress={onTryAgain} />
            ) : null}
            <InsetGroupedActionRow icon="delete" label={t('sent.remove')} onPress={onRemove} destructive />
          </InsetGroupedList>
          <Text variant="footnote" color={storyColors.secondaryLabel}>
            {t('sent.removeNote')}
          </Text>
        </>
      ) : null}
      <ReelRows {...rows} />
    </PostPage>
  );
}

const styles = StyleSheet.create({
  beside: { flexDirection: 'row', gap: spacing[4] },
  stacked: { gap: spacing[4] },
  still: { width: 124, height: 220 },
  words: { flex: 1, gap: spacing[1] },
  line: { marginTop: spacing[2] },
});
