import { StyleSheet } from 'react-native';
import type { VideoPlayer } from 'expo-video';
import { PostHogMaskView } from 'posthog-react-native';
import { STRIP_HEIGHT, stillsAcross, StripStills } from '../video-compare/StripStills';
import { useStripFrames } from '../video-compare/use-strip-frames';

type PlayerStillsProps = { player: VideoPlayer; isReady: boolean; seconds: number; aspect: number; width: number };

/** The picked video as a row of stills. Session replay never sees them. */
export function PlayerStills({ player, isReady, seconds, aspect, width }: PlayerStillsProps) {
  const count = stillsAcross(width, aspect);
  // A player that has nothing loaded yet answers with no stills at all, and never says so.
  const stills = useStripFrames(player, seconds, isReady ? count : 0, STRIP_HEIGHT);
  return (
    <PostHogMaskView style={styles.stills}>
      <StripStills stills={stills} count={count} />
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({ stills: { flex: 1 } });
