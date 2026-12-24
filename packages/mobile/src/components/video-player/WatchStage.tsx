import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Image, type ImageProps } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { PostHogMaskView } from 'posthog-react-native';
import { announceQueued } from '../../lib/announce-queued';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

/** What there is to say in the middle of the stage, instead of or on top of the video. */
export type StageNotice =
  | 'loading'
  | {
      words: string;
      tryAgain?: () => void;
      /** A screen reader has it already. `useOwnWords` reads out how the climber's own video is doing. */
      isReadOut?: boolean;
    };

export type WatchStill = Pick<ImageProps, 'source' | 'cachePolicy'>;

type WatchStageProps = {
  /** What it is, for a screen reader: whose video. */
  label: string;
  /** The video. */
  children?: ReactNode;
  /** Shows until the video does. */
  still: WatchStill | null;
  notice: StageNotice | null;
  /** A tap on the video. The buttons below say the same to a screen reader. */
  onToggle?: () => void;
};

/** The room for the video, from edge to edge. Session replay never sees what is in here. */
export function WatchStage({ label, children, still, notice, onToggle }: WatchStageProps) {
  const { t } = useTranslation('video');
  const says = typeof notice === 'string' ? null : notice;
  // It comes up long after the screen was read, and nothing else tells a screen reader the wait is over.
  const news = says && !says.isReadOut ? says.words : null;
  useEffect(() => {
    if (news) {
      announceQueued(news);
    }
  }, [news]);
  return (
    <PostHogMaskView style={styles.stage}>
      <Pressable style={styles.fill} onPress={onToggle} disabled={!onToggle} accessible={false}>
        <View style={styles.fill} accessible accessibilityRole="image" accessibilityLabel={label}>
          {children}
          {still ? <Image {...still} style={styles.over} contentFit="contain" /> : null}
        </View>
      </Pressable>
      {notice === 'loading' ? (
        <View style={[styles.over, styles.notice, styles.untouchable]}>
          <ActivityIndicator color={storyColors.label} accessibilityLabel={t('compare.loadingOne')} />
        </View>
      ) : null}
      {says ? (
        <View style={[styles.over, styles.notice, still ? styles.dim : null]}>
          <Text variant="body" color={storyColors.label} style={styles.words} accessibilityRole="alert">
            {says.words}
          </Text>
          {says.tryAgain ? (
            <Button title={t('sent.tryAgain')} variant="tonal" over="content" onPress={says.tryAgain} />
          ) : null}
        </View>
      ) : null}
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: 'hidden' },
  fill: { flex: 1 },
  over: { ...StyleSheet.absoluteFill },
  untouchable: { pointerEvents: 'none' },
  notice: { alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[8] },
  dim: { backgroundColor: 'rgba(0,0,0,0.65)' },
  words: { textAlign: 'center' },
});
