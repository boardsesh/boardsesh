import { useEffect, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { LOG_VIDEOS } from '../../dev/fixtures/log-videos';
import { FLAT_STILL } from '../../dev/fixtures/videos';
import { StoryLogVideos } from '../../dev/stories/StoryLogVideos';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { PostedElsewhereRow } from '../your-videos/PostedElsewhereRow';

// The picture of a log's videos by itself, in every state. On the rows it is in the stories of each logbook.

const noop = () => {};

const NAMES: Record<keyof typeof LOG_VIDEOS, string> = {
  one: 'One posted',
  two: 'Two posted',
  many: 'Fourteen, of which the server sent ten',
  noPicture: 'A poster that did not load',
  posting: 'Yours: posting, 43%',
  almostLive: 'Yours: almost live',
  failed: 'Yours: did not post',
  takenDown: 'Yours: hidden while we check',
  onePrivate: 'Yours: one private attempt',
  privatePile: 'Yours: seven private attempts',
  mixed: 'Yours: a posted send and four private tries',
  onlyYou: 'Yours: posted on a log that only you see',
};
const STATES = Object.entries(LOG_VIDEOS).map(([state, videos]) => ({
  state,
  videos,
  name: NAMES[state as keyof typeof LOG_VIDEOS],
}));

type Ready = Pick<StoryRenderControls, 'onReady' | 'onError'>;
/** The posters are images, so they have to be there before the picture is taken. */
function WithPosters({ onReady, onError, children }: Ready & { children: ReactNode }) {
  useEffect(() => Image.getSize(FLAT_STILL, onReady, onError), [onReady, onError]);
  return children;
}

function State({ name, videos }: { name: string; videos: LogVideos }) {
  return (
    <View style={styles.state}>
      <StoryLogVideos videos={videos} />
      <Text variant="footnote" style={styles.name}>
        {name}
      </Text>
    </View>
  );
}

const POSTED = [LOG_VIDEOS.one, LOG_VIDEOS.takenDown].flatMap(({ posted }) => posted);

const stories: StoryModule = {
  title: 'Beta videos / On a log',
  stories: {
    states: {
      name: 'Every state of the picture',
      readiness: 'explicit',
      render: (controls) => (
        <WithPosters {...controls}>
          {STATES.map(({ state, name, videos }) => (
            <State key={state} name={name} videos={videos} />
          ))}
        </WithPosters>
      ),
    },
    yourVideos: {
      name: 'Your videos: posted videos this phone has no copy of',
      readiness: 'explicit',
      render: (controls) => (
        <WithPosters {...controls}>
          {POSTED.map((video) => (
            <PostedElsewhereRow
              key={video.id}
              posted={{ video, row: { angle: 40, isMirror: false, postedAt: '2026-10-26T10:00:00Z' } }}
              onOpen={noop}
            />
          ))}
        </WithPosters>
      ),
    },
  },
};
export default stories;

const styles = StyleSheet.create({
  state: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[4],
    paddingVertical: spacing[2],
    paddingLeft: spacing[3],
  },
  name: { flex: 1 },
});
