import { useEffect } from 'react';
import { Image, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FLAT_STILL, theirVideo } from '../../dev/fixtures/videos';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useAllThere } from '../../dev/stories/VideoPageScene';
import { ToastProvider } from '../../providers/toast-provider';
import { SHELF_HEADER_CONTENT_GAP, ShelfHeader } from '../ShelfHeader';
import { HomeStory } from './Home.stories';
import { linkGradeKey, type LinkGrades } from './link-grades';
import { HomeBetaShelf, type HomeBetaItem } from './HomeBetaShelf';

// Fresh beta on Home with videos posted here (#9148). Every picture is one flat colour.

const noop = () => {};
const { climb } = theirVideo();
const posted = (id: string, displayName: string, name: string, seconds: number): HomeBetaItem => ({
  kind: 'video',
  video: theirVideo({
    id: `story-${id}`,
    climb: { ...climb, uuid: `story-climb-${id}`, name },
    climber: { id: `story-climber-${id}`, displayName, avatarUrl: null },
    seconds,
    like: { liked: false, count: displayName.length },
    commentCount: id === 'one' ? 3 : 0,
  }),
});
const POSTED = [
  posted('one', 'Morgan', 'Left Hand First', 24),
  posted('two', 'Kim', 'Slab Dog', 31),
  posted('three', 'Robin', 'The Long Way Round the Corner', 12),
  posted('four', 'Maximiliana Featherstonehaugh', 'Pocket Change', 71),
];
const LINKED: Extract<HomeBetaItem, { kind: 'link' }> = {
  kind: 'link',
  video: {
    climbName: 'Warm Hands',
    boardType: 'kilter',
    layoutId: 1,
    betaLink: {
      climb_uuid: 'story-climb-link',
      link: 'https://www.instagram.com/reel/story/',
      foreign_username: 'samclimbs',
      thumbnail: FLAT_STILL,
      angle: 40,
      is_listed: true,
      created_at: '2026-12-20T10:00:00.000Z',
      tick_uuid: null,
      board_id: null,
    },
  },
};

const LINK_GRADES: LinkGrades = new Map([[linkGradeKey(LINKED.video), '6c/V5']]);

function BetaShelf({ items }: { items: readonly HomeBetaItem[] }) {
  const { t } = useTranslation('feed');
  return (
    <ToastProvider>
      <ShelfHeader
        title={t('mobile.home.sections.beta.titleNamed', { board: 'Kilter' })}
        action={{ label: t('mobile.home.sections.beta.watchAll'), onPress: noop }}
      />
      <View style={{ paddingTop: SHELF_HEADER_CONTENT_GAP }}>
        <HomeBetaShelf items={items} linkGrades={LINK_GRADES} onOpenVideo={noop} onOpenClimb={noop} />
      </View>
    </ToastProvider>
  );
}

function OnHomeStory({ onReady, onError }: StoryRenderControls) {
  const isThere = useAllThere(['feed', 'covers'], onReady);
  useEffect(() => Image.getSize(FLAT_STILL, () => isThere('covers'), onError), [isThere, onError]);
  return <HomeStory onReady={() => isThere('feed')} onError={onError} sections={<BetaShelf items={POSTED} />} />;
}

function ShelfStory({ onReady, onError }: StoryRenderControls) {
  useEffect(() => Image.getSize(FLAT_STILL, onReady, onError), [onReady, onError]);
  return <BetaShelf items={[...POSTED.slice(0, 1), LINKED]} />;
}

const stories: StoryModule = {
  title: 'Home / Fresh beta',
  stories: {
    onHome: {
      name: 'Home with videos posted here',
      layout: 'fullscreen',
      tab: 'home',
      readiness: 'explicit',
      render: (controls) => <OnHomeStory {...controls} />,
    },
    withLinks: {
      name: 'One posted here, then one on Instagram',
      readiness: 'explicit',
      render: (controls) => <ShelfStory {...controls} />,
    },
  },
};
export default stories;
