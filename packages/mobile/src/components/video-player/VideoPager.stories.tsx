import { useEffect, useRef, type ComponentProps } from 'react';
import { Image } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BetaLink } from '@boardsesh/shared-schema';
import { FLAT_STILL, theirVideo } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useAllThere, VideoPageScene, type VideoPageSceneProps } from '../../dev/stories/VideoPageScene';
import { AlwaysDark } from '../../providers/theme-provider';
import { EndPageView } from './EndPageView';
import { PagerList, type PagerListHandle } from './PagerList';

// Between two videos (#9144), and after the last one. The videos are one flat colour.

const noop = () => {};
const CLIMB = 'Left Hand First';

type ScenePage = Pick<VideoPageSceneProps, 'video' | 'moment' | 'at'> & { key: string };
const keyOf = ({ key }: ScenePage) => key;

const [first, second] = [
  theirVideo(),
  theirVideo({ id: 'story-kim', climber: { id: 'story-kim', displayName: 'Kim', avatarUrl: null }, seconds: 31 }),
];
const onTheWay: ScenePage[] = [
  { key: 'first', video: first, moment: 'playing', at: 7 },
  { key: 'second', video: second, moment: 'loading' },
];
const withOneGone: ScenePage[] = [
  { key: 'gone', video: first, moment: 'gone' },
  { key: 'second', video: second, moment: 'loading' },
];

/** The real list, held where a finger would have it. `at` counts pages. */
function SwipeStory({ pages, at, onReady, onError }: StoryRenderControls & { pages: ScenePage[]; at: number }) {
  const list = useRef<PagerListHandle>(null);
  useEffect(() => list.current?.goTo(at), [at]);
  const isThere = useAllThere(['first', 'second'], onReady);
  return (
    <PagerList
      ref={list}
      pages={pages}
      keyOf={keyOf}
      renderPage={({ video, moment, at: seconds }, index) => (
        <VideoPageScene
          video={video}
          moment={moment}
          at={seconds}
          onReady={() => isThere(index === 0 ? 'first' : 'second')}
          onError={onError}
        />
      )}
      active={0}
      onActive={noop}
      isLocked={false}
      onPullDown={noop}
    />
  );
}

const link = (id: string, by: string, site: 'instagram' | 'tiktok'): BetaLink => ({
  climb_uuid: 'story-climb',
  link: site === 'instagram' ? `https://www.instagram.com/reel/${id}/` : `https://www.tiktok.com/@${by}/video/${id}`,
  foreign_username: by,
  angle: 40,
  thumbnail: FLAT_STILL,
  is_listed: true,
  tick_uuid: null,
  board_id: null,
  created_at: '2026-12-20T10:00:00.000Z',
});
const LINKS = [
  link('story1', 'morgan.climbs', 'instagram'),
  link('7300000000000000001', 'kimsends', 'tiktok'),
  link('story2', 'robin', 'instagram'),
  link('story3', 'alex.on.board', 'instagram'),
];

type End = { of: 'climb' | 'climber' } & Partial<Pick<ComponentProps<typeof EndPageView>, 'add' | 'links' | 'rest'>>;

function EndStory({ of, onReady, onError, rest = 'all', ...more }: StoryRenderControls & End) {
  const { t } = useTranslation('video');
  useEffect(() => Image.getSize(FLAT_STILL, onReady, onError), [onReady, onError]);
  return (
    <EndPageView
      {...more}
      title={of === 'climb' ? t('pager.endOfClimb', { climb: CLIMB }) : t('pager.endOfClimber', { name: 'Morgan' })}
      rest={rest}
      onTryAgain={noop}
      onOpenLink={noop}
      // Not read out: the story opens on it.
      isActive={false}
      onPrevious={noop}
      onClose={noop}
    />
  );
}

const story = (name: string, render: ComponentStory['render']): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <AlwaysDark>{render(controls)}</AlwaysDark>,
});
const swipe = (name: string, pages: ScenePage[], at: number) =>
  story(name, (controls) => <SwipeStory {...controls} pages={pages} at={at} />);
const end = (name: string, page: End) => story(name, (controls) => <EndStory {...controls} {...page} />);
const add = { onPress: noop, isPicking: false, getting: null };

const stories: StoryModule = {
  title: 'Beta videos / Swiping',
  stories: {
    halfway: swipe('Halfway to the next video', onTheWay, 0.5),
    pastOneThatIsGone: swipe('Past one that is gone', withOneGone, 0.25),
    endOfClimb: end('Last page: a climb', { of: 'climb', add }),
    endOfClimbWithLinks: end('Last page: a climb with links', { of: 'climb', add, links: LINKS }),
    endOfClimber: end('Last page: a climber', { of: 'climber' }),
    endFailed: end('Last page: the rest did not load', { of: 'climber', rest: 'failed' }),
  },
};
export default stories;
