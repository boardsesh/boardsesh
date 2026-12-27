import { PostHogMaskView } from 'posthog-react-native';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ComponentProps } from 'react';
import { WatchAttempt } from '../attempts/WatchAttempt';
import { storyColors } from '../story-player/story-palette';

/** The trim editor in place of the page it was opened from, so going back from it is the player again. */
export function AttemptEditor(props: ComponentProps<typeof WatchAttempt>) {
  const { top, bottom, left, right } = useSafeAreaInsets();
  return (
    <PostHogMaskView
      style={[styles.page, { paddingTop: top, paddingBottom: bottom, paddingLeft: left, paddingRight: right }]}
    >
      <WatchAttempt {...props} />
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: storyColors.ground } });
