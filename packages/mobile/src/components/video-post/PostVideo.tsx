import { memo, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { VideoFrame, type VideoFrameProps } from './VideoFrame';

type VideoNoticeProps = { isReady: boolean; hasFailed: boolean };

/** Why there is nothing to see of the picked video yet. It goes over what shows of it, not over all of it. */
export const VideoNotice = memo(function VideoNotice({ isReady, hasFailed }: VideoNoticeProps) {
  const { t } = useTranslation('video');
  return isReady ? null : (
    <View style={styles.notice}>
      {hasFailed ? (
        <Text variant="body" color={storyColors.label} style={styles.words} accessibilityRole="alert">
          {t('compare.failed')}
        </Text>
      ) : (
        <ActivityIndicator color={storyColors.label} accessibilityLabel={t('compare.loadingOne')} />
      )}
    </View>
  );
});

type PostVideoProps = VideoFrameProps & { canPlay: boolean; onToggle: () => void };

/** The video that is about to be posted, the way it will be. A tap plays it, like the play button. */
export function PostVideo({ canPlay, onToggle, children, ...frame }: PostVideoProps) {
  return (
    <VideoFrame {...frame}>
      {/* A screen reader has the play button, and goes past this to what is in it. */}
      <Pressable style={styles.fill} onPress={onToggle} disabled={!canPlay} accessible={false}>
        {children}
      </Pressable>
    </VideoFrame>
  );
}

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
  notice: {
    ...StyleSheet.absoluteFill,
    pointerEvents: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing[4],
  },
  words: { textAlign: 'center' },
});
