import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { PostHogMaskView } from 'posthog-react-native';
import type { VideoPlayer } from 'expo-video';
import { SIDES, type Side, type SideTimes } from '@boardsesh/video-compare';
import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { aspectOf } from './stage-layout';
import type { LineUp } from './use-line-up';
import { ZoomStrip } from './ZoomStrip';

type LineUpStripsProps = Pick<LineUp, 'at' | 'moves' | 'clashes' | 'onStrip' | 'seek' | 'goToMove' | 'onHold'> & {
  players: Record<Side, VideoPlayer>;
  videos: Record<Side, ComparedVideo>;
  names: Record<Side, string>;
  seconds: SideTimes;
  isBusy: boolean;
};

/** Each video on its own strip. Masked like the stage: these are stills of the same videos. */
export const LineUpStrips = memo(function LineUpStrips({
  players,
  videos,
  names,
  seconds,
  at,
  moves,
  clashes,
  isBusy,
  onStrip,
  seek,
  goToMove,
  onHold,
}: LineUpStripsProps) {
  // Kept between seeks, so a drag is not given new gestures halfway.
  const pins = useMemo(() => ({ a: moves.map(({ at: { a } }) => a), b: moves.map(({ at: { b } }) => b) }), [moves]);
  return (
    <PostHogMaskView style={styles.strips}>
      {SIDES.map((side) => (
        <ZoomStrip
          key={side}
          name={names[side]}
          player={players[side]}
          seconds={seconds[side]}
          aspect={aspectOf(videos[side])}
          flipped={videos[side].flipped}
          at={at[side]}
          onStrip={onStrip[side]}
          isBusy={isBusy}
          pins={pins[side]}
          clashes={clashes}
          onSeek={seek[side]}
          onPin={goToMove}
          onHold={onHold[side]}
        />
      ))}
    </PostHogMaskView>
  );
});

const styles = StyleSheet.create({ strips: { gap: spacing[2], paddingTop: spacing[2] } });
