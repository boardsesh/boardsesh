import { memo, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { VideoPlayer } from 'expo-video';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { PlainVideo } from '../video-compare/PlainVideo';
import { VideoFrame } from './VideoFrame';

type VideoPictureProps = { player: VideoPlayer; isReady: boolean; hasFailed: boolean };

/** The picked video in the room it gets, or why there is nothing to see yet. */
export const VideoPicture = memo(function VideoPicture({ player, isReady, hasFailed }: VideoPictureProps) {
  const { t } = useTranslation('video');
  return (
    <>
      <PlainVideo player={player} />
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
    </>
  );
});

type PostVideoProps = { aspect: number; canPlay: boolean; onToggle: () => void; children: ReactNode };

/** The video that is about to be posted, in its own shape. A tap plays it, like the play button. */
export function PostVideo({ aspect, canPlay, onToggle, children }: PostVideoProps) {
  return (
    <VideoFrame aspect={aspect}>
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
