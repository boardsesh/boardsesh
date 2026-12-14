import { EMPTY, ESTABLISHED, PUBLIC_CLIMBER, TYPICAL } from '../../dev/fixtures/profile-summary-data';
import { ProfileSummaryStory } from '../../dev/fixtures/profile-summary-story';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule } from '../../dev/stories/types';
import { GradePyramidCard } from './GradePyramidCard';
import { WeeklyVolumeBars } from './WeeklyVolumeBars';

/** The two chart cards on their own, at the extremes of the data. */
function ChartSizes() {
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>December scope</StoryPageLabel>
      <GradePyramidCard rows={ESTABLISHED.summary.gradePyramid} perspective="self" />
      <StoryPageLabel>All-time scope, 8 sends</StoryPageLabel>
      <GradePyramidCard rows={TYPICAL.summary.gradePyramid} perspective="self" />
      <StoryPageLabel>Weeks: seven of twelve</StoryPageLabel>
      <WeeklyVolumeBars weeks={ESTABLISHED.summary.weekSeries} consistency={ESTABLISHED.summary.consistency} />
      <StoryPageLabel>Weeks: one active week</StoryPageLabel>
      <WeeklyVolumeBars weeks={TYPICAL.summary.weekSeries} consistency={TYPICAL.summary.consistency} />
    </StoryPage>
  );
}

const stories: StoryModule = {
  title: 'Profile / Summary',
  stories: {
    established: {
      name: 'Established: December, 8 grades, 12 followers',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <ProfileSummaryStory fixture={ESTABLISHED} {...controls} />,
    },
    typical: {
      name: 'Typical: 8 sends all time, 3 grades, import hint',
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
      name: 'Grade pyramid and weekly bars at both extremes',
      render: () => <ChartSizes />,
    },
  },
};
export default stories;
