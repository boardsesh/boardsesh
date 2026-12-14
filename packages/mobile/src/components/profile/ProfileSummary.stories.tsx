import {
  EMPTY,
  ESTABLISHED,
  LONG_AGO,
  PUBLIC_CLIMBER,
  THIS_WEEK_ONLY,
  TYPICAL,
} from '../../dev/fixtures/profile-summary-data';
import { ProfileSummaryStory } from '../../dev/fixtures/profile-summary-story';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule } from '../../dev/stories/types';
import { GradePyramidCard } from './GradePyramidCard';
import { WeeklyVolumeBars } from './WeeklyVolumeBars';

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
      name: 'Typical: nothing in December, 8 sends all time, import hint',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={TYPICAL} {...controls} />,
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
    charts: {
      name: 'Grade pyramid and weekly bars at the extremes',
      render: () => <ChartSizes />,
    },
  },
};
export default stories;
