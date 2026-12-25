import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PostHogMaskView } from 'posthog-react-native';
import { cardCorners } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { fitInside } from '../video-compare/stage-layout';
import { useStageSize } from '../video-compare/use-stage-size';

/** The room there is for a video, with all of the video inside it. Session replay never sees what is in here. */
export function VideoFrame({ aspect, children }: { aspect: number; children: ReactNode }) {
  const { stage, measure } = useStageSize();
  return (
    <View style={styles.room} onLayout={measure}>
      {stage ? <PostHogMaskView style={[styles.video, fitInside(stage, aspect)]}>{children}</PostHogMaskView> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  room: { flex: 1 },
  video: { ...cardCorners, position: 'absolute', overflow: 'hidden', backgroundColor: storyColors.quiet },
});
