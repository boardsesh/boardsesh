import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { PostHogMaskView } from 'posthog-react-native';
import type { VideoPlayer } from 'expo-video';
import { SIDES, type Side, type SideTimes } from '@boardsesh/video-compare';
import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { aspectOf } from './stage-layout';
import { VideoStrip } from './VideoStrip';

type LineUpStripsProps = {
  players: Record<Side, VideoPlayer>;
  videos: Record<Side, ComparedVideo>;
  names: Record<Side, string>;
  seconds: SideTimes;
  at: SideTimes;
  onSeek: Record<Side, (to: number) => void>;
};

/** Each video on its own strip. Masked like the stage: these are stills of the same videos. */
export const LineUpStrips = memo(function LineUpStrips({
  players,
  videos,
  names,
  seconds,
  at,
  onSeek,
}: LineUpStripsProps) {
  return (
    <PostHogMaskView style={styles.strips}>
      {SIDES.map((side) => (
        <VideoStrip
          key={side}
          name={names[side]}
          player={players[side]}
          seconds={seconds[side]}
          aspect={aspectOf(videos[side])}
          flipped={videos[side].flipped}
          at={at[side]}
          onSeek={onSeek[side]}
        />
      ))}
    </PostHogMaskView>
  );
});

const styles = StyleSheet.create({ strips: { gap: spacing[4], paddingTop: spacing[4], paddingBottom: spacing[2] } });
