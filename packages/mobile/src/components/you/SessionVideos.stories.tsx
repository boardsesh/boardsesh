import { useEffect } from 'react';
import { Image, ScrollView, View } from 'react-native';
import { SessionFeedStoryCard } from '../../dev/fixtures/session-feed';
import { STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { FLAT_STILL, theirVideo } from '../../dev/fixtures/videos';
import { StoryPage } from '../../dev/stories/StoryPage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { SessionFeedItem } from '@boardsesh/shared-schema';
import { ClimbLaterBookmarkView } from '../climb-later/ClimbLaterBookmarkView';
import { STORY_FEED_SESSION } from '../session/workout/workout-story-fixtures';

// The videos of a session on its card in the crew feed (#9611). A card without any stays as it was.

const noop = () => {};
const [CLIMB] = STORY_CLIMBS;
const SESSION: SessionFeedItem = {
  ...STORY_FEED_SESSION,
  hardestGrade: CLIMB.difficulty,
  hardestSend: {
    uuid: 'story-tick',
    userId: 'story-user',
    climbUuid: CLIMB.uuid,
    climbName: CLIMB.name,
    boardType: 'kilter',
    layoutId: 1,
    angle: 40,
    status: 'send',
    attemptCount: 3,
    difficultyName: CLIMB.difficulty,
    isMirror: false,
    isBenchmark: false,
    isNoMatch: false,
    frames: CLIMB.frames,
    climbedAt: '2026-10-26T10:00:00.000Z',
  },
};
/** Home's column on a tablet. A phone scrolls it sideways. */
const TABLET_COLUMN = 672;
const { climb } = theirVideo();
const VIDEOS = [
  theirVideo({ id: 'session-1' }),
  theirVideo({ id: 'session-2', seconds: 71 }),
  theirVideo({ id: 'session-3', seconds: 9 }),
];
const LONG = theirVideo({
  id: 'session-long',
  climb: { ...climb, name: 'The long way round to the very top hold', difficulty: '8b+/V14' },
});

type Shown = { videos: typeof VIDEOS; moreCount: number; isWide?: boolean };

function Card({
  videos,
  moreCount,
  isWide = false,
  onReady,
  onError,
}: Shown & Pick<StoryRenderControls, 'onReady' | 'onError'>) {
  // With videos there is no board on the card, and the posters are what the picture waits for.
  const hasVideos = videos.length > 0;
  useEffect(() => (hasVideos ? Image.getSize(FLAT_STILL, onReady, onError) : undefined), [hasVideos, onReady, onError]);
  const shown = (
    <SessionFeedStoryCard
      session={SESSION}
      videos={{ videos, largePosterUrl: null, moreCount }}
      bookmark={<ClimbLaterBookmarkView place="card" isSaved={false} onPress={noop} />}
      onReady={onReady}
      onError={onError}
    />
  );
  return (
    <StoryPage ground="grouped">
      {isWide ? (
        <ScrollView horizontal>
          <View style={{ width: TABLET_COLUMN }}>{shown}</View>
        </ScrollView>
      ) : (
        shown
      )}
    </StoryPage>
  );
}

const card = (name: string, videos: typeof VIDEOS, moreCount = 0, isWide = false): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady, onError }) => (
    <Card videos={videos} moreCount={moreCount} isWide={isWide} onReady={onReady} onError={onError} />
  ),
});

const stories: StoryModule = {
  title: 'Home / Session card videos',
  stories: {
    none: card('No video: the hardest send', []),
    one: card('One video', VIDEOS.slice(0, 1)),
    two: card('Two videos', VIDEOS.slice(0, 2)),
    three: card('Three videos', VIDEOS),
    more: card('Three videos and four more', VIDEOS, 4),
    wide: card('A wide card, as on a tablet', VIDEOS, 4, true),
    wideOne: card('A wide card with one video', VIDEOS.slice(0, 1), 0, true),
    longName: card('A long name never cuts the grade', [LONG]),
    noPicture: card('A still that is not there', [theirVideo({ id: 'session-dark', posterUrl: null }), VIDEOS[1]]),
  },
};
export default stories;
