// The Profile summary over fixtures. For the largest text sizes, capture `points-large-text` with the
// simulator's text size at its accessibility maximum (AX5): the Points rows wrap, never cut off.
import type { ContributionStanding } from '@boardsesh/graphql/operations';
import { STORY_EMPTY_STANDING, STORY_NEW_CLIMBER_STANDING, STORY_STANDING } from '../../dev/fixtures/contributions';
import {
  EMPTY,
  ESTABLISHED,
  LONG_AGO,
  PUBLIC_CLIMBER,
  THIS_WEEK_ONLY,
  TYPICAL,
} from '../../dev/fixtures/profile-summary-data';
import { ProfileSummaryStory, type ProfileStoryBody } from '../../dev/fixtures/profile-summary-story';
import { OwnRungLineStory, PUBLIC_POINTS_MOVED_UP, PublicPointsStory } from '../../dev/fixtures/public-points-story';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { PROFILE_SECTION_IDS } from '../../lib/profile-sections';
import { GradePyramidCard } from './GradePyramidCard';
import { ProfilePointsShelfView } from './points/ProfilePointsShelfView';
import { ProfileSectionsSheet } from './ProfileSectionsSheet';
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

// Story only: Points comes first so the shot shows it on the first screen. It ships after Logbook.
const POINTS_MOVED_UP = ['points', ...PROFILE_SECTION_IDS.filter((sectionId) => sectionId !== 'points')] as const;
const noop = () => {};

/** The typical Profile with the Points shelf, from the Your points fixtures. */
function PointsShelfStory({
  standing,
  isPrivate = false,
  visibleToOthers = false,
  ...controls
}: StoryRenderControls & {
  standing: ContributionStanding;
  isPrivate?: boolean;
  visibleToOthers?: boolean;
}) {
  const shelves = {
    points: (
      <ProfilePointsShelfView
        standing={standing}
        isPrivate={isPrivate}
        visibleToOthers={visibleToOthers}
        onOpen={noop}
      />
    ),
  };
  return (
    <ProfileSummaryStory
      fixture={TYPICAL_WITHOUT_CARD}
      body={{ kind: 'ready', sections: POINTS_MOVED_UP, shelves }}
      {...controls}
    />
  );
}

/** The shelf at each progress line, for the largest text sizes: every row wraps instead of cutting off. */
function PointsShelfSizes() {
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Rung 4 at 260 points</StoryPageLabel>
      <ProfilePointsShelfView standing={STORY_STANDING} onOpen={noop} />
      <StoryPageLabel>12 points, below the first rung</StoryPageLabel>
      <ProfilePointsShelfView standing={STORY_NEW_CLIMBER_STANDING} onOpen={noop} />
      <StoryPageLabel>No points yet</StoryPageLabel>
      <ProfilePointsShelfView standing={STORY_EMPTY_STANDING} onOpen={noop} />
    </StoryPage>
  );
}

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
    points: {
      name: 'Points shelf, Rung 4 at 260 points (moved up for the shot)',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PointsShelfStory standing={STORY_STANDING} {...controls} />,
    },
    pointsNewClimber: {
      name: 'Points shelf, 12 points: first rung line (moved up for the shot)',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PointsShelfStory standing={STORY_NEW_CLIMBER_STANDING} {...controls} />,
    },
    pointsEmpty: {
      name: 'Points shelf, no points yet: what earns points (moved up for the shot)',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PointsShelfStory standing={STORY_EMPTY_STANDING} {...controls} />,
    },
    pointsVisibleToOthers: {
      name: 'Points shelf, once visitors see your rung: Shown on your profile (moved up for the shot)',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PointsShelfStory standing={STORY_STANDING} visibleToOthers {...controls} />,
    },
    pointsLargeText: {
      name: 'Points shelf at every progress line: shoot at the largest text size (AX5)',
      render: () => <PointsShelfSizes />,
    },
    pointsPrivate: {
      name: 'Points shelf, private account: only you see it (moved up for the shot)',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PointsShelfStory standing={STORY_STANDING} isPrivate {...controls} />,
    },
    publicD1ShelfOnly: {
      name: 'Another climber, D1 A: Points shelf after Logbook, no rung on the follower line',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PublicPointsStory placement="shelfOnly" {...controls} />,
    },
    publicD1Line: {
      name: 'Another climber, D1 B: "38 followers · 12 following · Rung 6"',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PublicPointsStory placement="shelfAndLine" {...controls} />,
    },
    publicD1OwnLine: {
      name: 'Your own Profile, D1 C: "· Rung 4" on your own follower line',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <OwnRungLineStory {...controls} />,
    },
    publicShelf: {
      name: 'Another climber, D2 A: Points shelf, Rung 6 · 1,240 points (moved up for the shot)',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PublicPointsStory sections={PUBLIC_POINTS_MOVED_UP} {...controls} />,
    },
    publicShelfMonth: {
      name: 'Another climber, D2 B: Points shelf with 310 this month (moved up for the shot)',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => (
        <PublicPointsStory sections={PUBLIC_POINTS_MOVED_UP} detail="lifetimeAndMonth" {...controls} />
      ),
    },
    publicCompareSheet: {
      name: 'Another climber, Points sheet open: Priya Rung 6 · 1,240 beside You Rung 4 · 260',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PublicPointsStory sections={PUBLIC_POINTS_MOVED_UP} sheet="onARung" {...controls} />,
    },
    publicCompareSheetNewViewer: {
      name: 'Another climber, Points sheet open: You at 12 points, first rung at 25',
      layout: 'fullscreen',
      tab: 'profile',
      readiness: 'explicit',
      render: (controls) => <PublicPointsStory sections={PUBLIC_POINTS_MOVED_UP} sheet="new" {...controls} />,
    },
    editSections: {
      name: 'Edit sections: the Points row and what hiding changes',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <ProfileSectionsSheet visible onClose={noop} pointsAvailable onPresented={onReady} />,
    },
    charts: {
      name: 'Grade pyramid and weekly bars at the extremes',
      render: () => <ChartSizes />,
    },
  },
};
export default stories;
