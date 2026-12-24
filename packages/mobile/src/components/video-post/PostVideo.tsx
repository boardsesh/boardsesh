import { memo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { VideoView, type VideoPlayer } from 'expo-video';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { VideoFrame } from './VideoFrame';

type PostVideoProps = {
  player: VideoPlayer;
  aspect: number;
  isReady: boolean;
  hasFailed: boolean;
  onToggle: () => void;
};

/** The video that is about to be posted. A tap plays it, like the button beside the strip. */
export const PostVideo = memo(function PostVideo({ player, aspect, isReady, hasFailed, onToggle }: PostVideoProps) {
  const { t } = useTranslation('video');
  return (
    <VideoFrame aspect={aspect}>
      {/* A screen reader has the button beside the strip. */}
      <Pressable style={styles.fill} onPress={onToggle} disabled={!isReady} accessible={false}>
        <VideoView
          player={player}
          style={styles.fill}
          contentFit="contain"
          nativeControls={false}
          // Android draws the rounded corners only on a texture.
          surfaceType="textureView"
          // iOS would put its Live Text button on every paused video.
          allowsVideoFrameAnalysis={false}
        />
      </Pressable>
      {isReady ? null : (
        <View style={styles.notice}>
          {hasFailed ? (
            <Text variant="body" color={storyColors.label} style={styles.words} accessibilityRole="alert">
              {t('compare.failed')}
            </Text>
          ) : (
            <ActivityIndicator color={storyColors.label} accessibilityLabel={t('compare.loadingOne')} />
          )}
        </View>
      )}
    </VideoFrame>
  );
});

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
