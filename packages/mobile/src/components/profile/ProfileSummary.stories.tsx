import {
  EMPTY,
  ESTABLISHED,
  LONG_AGO,
  PUBLIC_CLIMBER,
  THIS_WEEK_ONLY,
  TYPICAL,
} from '../../dev/fixtures/profile-summary-data';
import { ProfileSummaryStory, type ProfileStoryBody } from '../../dev/fixtures/profile-summary-story';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule } from '../../dev/stories/types';
import { GradePyramidCard } from './GradePyramidCard';
import { WeeklyVolumeBars } from './WeeklyVolumeBars';

// The same climber once the card is closed anywhere, or with `logbook-import-onboarding` off.
const TYPICAL_WITHOUT_CARD = { ...TYPICAL, importHint: false };

// A scope picked online, then lost with the signal: nothing kept for it, so the placard shows.
const OFFLINE_ON_A_YEAR: ProfileStoryBody = {
  kind: 'blocked',
  reason: 'offline',
  effectiveOffline: true,
  scope: { period: 'year', month: null, year: 2025, boardType: null },
};

/** The two chart cards on their own, at the extremes of the data. */
function ChartSizes() {
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>December: 14 sends, four grades</StoryPageLabel>
      <GradePyramidCard rows={ESTABLISHED.summary.gradePyramid} perspective="self" />
      <StoryPageLabel>All time: 8 sends, three grades</StoryPageLabel>
      <GradePyramidCard rows={TYPICAL.summary.gradePyramid} perspective="self" />
      <StoryPageLabel>Weeks: nine of twelve</StoryPageLabel>
      <WeeklyVolumeBars weeks={ESTABLISHED.summary.weekSeries} consistency={ESTABLISHED.summary.consistency} />
      <StoryPageLabel>Weeks: two of twelve, none this week</StoryPageLabel>
      <WeeklyVolumeBars weeks={TYPICAL.summary.weekSeries} consistency={TYPICAL.summary.consistency} />
      <StoryPageLabel>Weeks: only this one</StoryPageLabel>
      <WeeklyVolumeBars weeks={THIS_WEEK_ONLY.summary.weekSeries} consistency={THIS_WEEK_ONLY.summary.consistency} />
      <StoryPageLabel>Weeks: none of twelve</StoryPageLabel>
      <WeeklyVolumeBars weeks={LONG_AGO.summary.weekSeries} consistency={LONG_AGO.summary.consistency} />
    </StoryPage>
  );
}

const stories: StoryModule = {
  title: 'Profile / Summary',
  stories: {
    established: {
      name: 'Established: 14 sends in December, 4 grades, 12 followers',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={ESTABLISHED} {...controls} />,
    },
    typical: {
      name: 'Typical: nothing in December, 8 sends all time, import card',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={TYPICAL} {...controls} />,
    },
    typicalNoImportCard: {
      name: 'Typical, no import card: closed on Progress or Profile, or Bring your logbook off',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={TYPICAL_WITHOUT_CARD} {...controls} />,
    },
    empty: {
      name: 'Empty: no ticks yet',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={EMPTY} {...controls} />,
    },
    public: {
      name: 'Another climber: avatar, name, Follow',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={PUBLIC_CLIMBER} {...controls} />,
    },
    private: {
      name: 'Another climber, private: name and Request to follow over the lock',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={PUBLIC_CLIMBER} body={{ kind: 'private' }} {...controls} />,
    },
    loading: {
      name: 'First open: still placeholder while the summary loads',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={ESTABLISHED} body={{ kind: 'loading' }} {...controls} />,
    },
    offlineCached: {
      name: 'No signal: the kept default scope still shows',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={ESTABLISHED} {...controls} />,
    },
    offlineScope: {
      name: 'No signal on 2025: placard under the scope capsule',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={ESTABLISHED} body={OFFLINE_ON_A_YEAR} {...controls} />,
    },
    error: {
      name: 'First open failed: retry placard',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => (
        <ProfileSummaryStory
          fixture={ESTABLISHED}
          body={{ kind: 'blocked', reason: 'error', effectiveOffline: false }}
          {...controls}
        />
      ),
    },
    sectionsHidden: {
      name: 'Edited: top sends, months and the shelves hidden',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => (
        <ProfileSummaryStory
          fixture={ESTABLISHED}
          body={{ kind: 'ready', sections: ['grades', 'climbingDays', 'logbook', 'sessions'] }}
          {...controls}
        />
      ),
    },
    charts: {
      name: 'Grade pyramid and weekly bars at the extremes',
      render: () => <ChartSizes />,
    },
  },
};
export default stories;
