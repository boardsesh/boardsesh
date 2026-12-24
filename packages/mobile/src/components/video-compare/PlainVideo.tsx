import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { VideoView, type VideoPlayer } from 'expo-video';

type PlainVideoProps = {
  player: VideoPlayer;
  style?: StyleProp<ViewStyle>;
  onFirstFrameRender?: () => void;
};

/** All of a video in the room it gets, without controls of its own. */
export function PlainVideo({ player, style, onFirstFrameRender }: PlainVideoProps) {
  return (
    <VideoView
      player={player}
      style={[styles.fill, style]}
      contentFit="contain"
      nativeControls={false}
      // Android can only fade, move, flip and round a video drawn into a texture.
      surfaceType="textureView"
      // iOS would put its Live Text button on every paused video.
      allowsVideoFrameAnalysis={false}
      onFirstFrameRender={onFirstFrameRender}
    />
  );
}

const styles = StyleSheet.create({ fill: { width: '100%', height: '100%' } });
