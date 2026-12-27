import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PostHogMaskView } from 'posthog-react-native';
import { DRAWN_FRAME, placeVideo, type VideoLayout } from '@boardsesh/video-edit';
import { cardCorners } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { fitInside } from '../video-compare/stage-layout';
import { useStageSize } from '../video-compare/use-stage-size';

export type VideoFrameProps = {
  /** Width over height of the clip. */
  aspect: number;
  /** The part that is posted, which fills an upright frame. Without one all of the video shows, in its own shape. */
  crop?: VideoLayout | null;
  /** In the middle of what shows, wherever the video itself is. */
  notice?: ReactNode;
  children: ReactNode;
};

/** The room there is for a video, with as much of it as is posted. Session replay never sees what is in here. */
export function VideoFrame({ aspect, crop = null, notice, children }: VideoFrameProps) {
  const { stage, measure } = useStageSize();
  const frame = stage && fitInside(stage, crop ? DRAWN_FRAME.width / DRAWN_FRAME.height : aspect);
  return (
    <View style={styles.room} onLayout={measure}>
      {frame ? (
        <PostHogMaskView style={[styles.video, frame]}>
          {/* Always there, so a video plays on when it gets a crop or loses it. */}
          <View style={[styles.placed, crop ? placeVideo(frame, aspect, crop) : styles.whole]}>{children}</View>
          {notice}
        </PostHogMaskView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  room: { flex: 1 },
  // The left of a video is on the left in every language.
  video: {
    ...cardCorners,
    position: 'absolute',
    overflow: 'hidden',
    direction: 'ltr',
    backgroundColor: storyColors.quiet,
  },
  placed: { position: 'absolute' },
  whole: { left: 0, top: 0, width: '100%', height: '100%' },
});
