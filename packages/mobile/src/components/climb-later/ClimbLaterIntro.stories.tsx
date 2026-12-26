import { StyleSheet, View } from 'react-native';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { ClimbLaterIntroContent } from '../../lib/climb-later/climb-later-intro-rule';
import { ClimbLaterIntroSheet } from './ClimbLaterIntroSheet';

const noop = () => {};

/** The real sheet, without the prompt around it: nothing is stored, sent or opened. */
function IntroStory({ content, onReady }: { content: ClimbLaterIntroContent } & Pick<StoryRenderControls, 'onReady'>) {
  return (
    <View style={styles.fill}>
      <ClimbLaterIntroSheet visible content={content} onClose={noop} onSeeList={noop} onPresented={onReady} />
    </View>
  );
}

const story = (name: string, content: ClimbLaterIntroContent) => ({
  name,
  layout: 'fullscreen' as const,
  readiness: 'explicit' as const,
  render: ({ onReady }: StoryRenderControls) => <IntroStory content={content} onReady={onReady} />,
});

const stories: StoryModule = {
  title: 'Climb later / Introduction',
  stories: {
    withCount: story('Favorites, with the number', { kind: 'counted', climbs: 23 }),
    oneFavorite: story('One favorite', { kind: 'counted', climbs: 1 }),
    withoutCount: story('Favorites, number not known', { kind: 'unknown' }),
    noFavorites: story('No favorites', { kind: 'none' }),
    // The device sets these two: the largest accessibility text size, and an iPad.
    largeText: story('Largest text (set it on the device)', { kind: 'counted', climbs: 23 }),
    ipad: story('iPad (open it on one)', { kind: 'counted', climbs: 23 }),
  },
};

export default stories;

const styles = StyleSheet.create({ fill: { flex: 1 } });
