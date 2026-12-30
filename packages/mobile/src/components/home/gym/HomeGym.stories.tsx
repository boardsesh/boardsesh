import { STORY_COMP_TIME_ZONE, storyUpcomingComp } from '../../../dev/fixtures/comp-live';
import { STORY_COMP_STARTS_AT } from '../../../dev/fixtures/comps';
import { STORY_GYM_PICKS } from '../../../dev/fixtures/gym-picks';
import type { StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import { compLeadUpOf } from '../../../lib/comps/comp-lead-up';
import { CompTimeZoneContext } from '../../../lib/comps/comp-time-zone';
import type { GymNotice } from '../../../lib/gym-notices/gym-notice-requests';
import { HomeStory } from '../Home.stories';
import { climbedToday } from './climbed-here-today';
import { HomeGymSectionView, type HomeGymSectionViewProps } from './HomeGymSectionView';

// "At {gym}" on Home (#9611). No photos: every face is a monogram.

const noop = () => {};

const NOTICE: GymNotice = {
  uuid: 'story-notice',
  gymUuid: 'story-gym',
  body: 'New set on the 12x12 this week, V2 to V8. The left side is still drying, so give it a day.',
  createdAt: '2026-12-29T09:00:00.000Z',
  expiresAt: '2027-01-12T09:00:00.000Z',
  postedByStaff: true,
  viewerCanRemove: false,
};
const climbed = (names: readonly string[], climberCount: number) =>
  climbedToday({
    climberCount,
    sendCount: climberCount * 4,
    windowHours: 24,
    climbers: names.map((displayName, index) => ({ id: `story-climber-${index}`, displayName, avatarUrl: null })),
  });
const TODAY = climbed(['Jun K', 'Hana W', 'Morgan', 'Robin'], 8);
const COMP = compLeadUpOf(storyUpcomingComp(STORY_COMP_STARTS_AT), 'week');

type Parts = Partial<Pick<HomeGymSectionViewProps, 'gymName' | 'notice' | 'picks' | 'today' | 'comp'>>;

const story = (name: string, parts: Parts) => ({
  name,
  layout: 'fullscreen' as const,
  tab: 'home' as const,
  readiness: 'explicit' as const,
  render: (controls: StoryRenderControls) => (
    <CompTimeZoneContext.Provider value={STORY_COMP_TIME_ZONE}>
      <HomeStory
        {...controls}
        sections={
          <HomeGymSectionView
            gymName="Rock Cellar"
            notice={null}
            picks={[]}
            today={null}
            comp={null}
            {...parts}
            onOpenGym={noop}
            onOpenToday={noop}
            onOpenPick={noop}
            onOpenComp={noop}
            onReportNotice={noop}
            onRemoveNotice={noop}
          />
        }
      />
    </CompTimeZoneContext.Provider>
  ),
});

const stories: StoryModule = {
  title: 'Home / At your gym',
  stories: {
    all: story('Every part', { notice: NOTICE, picks: STORY_GYM_PICKS, today: TODAY, comp: COMP }),
    noticeOnly: story('Only a notice', { notice: NOTICE }),
    picksOnly: story('Only picks', { picks: STORY_GYM_PICKS }),
    onePick: story('One pick and who climbed', { picks: STORY_GYM_PICKS.slice(0, 1), today: TODAY }),
    todayAndComp: story('Who climbed and a comp', { today: TODAY, comp: COMP }),
    nobodyNamed: story('Climbers who keep their names off', { today: climbed([], 3) }),
    long: story('A long gym name, a long notice and long names', {
      gymName: 'Internationales Kletterzentrum Oberammergau-Unterkirchen',
      notice: { ...NOTICE, body: 'We are resetting the whole board on Tuesday. '.repeat(6).trim() },
      today: climbed(['Maximiliana Featherstonehaugh', 'Bartholomew Wolfeschlegelstein', 'Kim', 'Sam', 'Robin'], 41),
    }),
    empty: story('Nothing going on', {}),
  },
};
export default stories;
