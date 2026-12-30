import { memo } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { HomeTopSectionId } from '../../lib/home-sections';
import { HomeBoardWeekSection } from './board-week/HomeBoardWeekSection';
import { FreshBetaGate } from './FreshBetaGate';
import { HomeGymSection } from './gym/HomeGymSection';
import { HomeBetaSection } from './HomeBetaSection';
import { HomeClimbLaterSection } from './HomeClimbLaterSection';
import { HomeCrewRingsSection } from './HomeCrewRingsSection';
import { HomeNewBenchmarksSection } from './HomeNewBenchmarksSection';
import { HomePlaylistsSection } from './HomePlaylistsSection';
import { HomeProjectBetaSection } from './HomeProjectBetaSection';
import { HomeProjectsSection } from './HomeProjectsSection';
import { HomeSectionPlaces } from './HomeSectionPlaces';
import { HomeSessionSection } from './HomeSessionSection';
import { HomeWeekSection } from './HomeWeekSection';
import { JumpBackInSection } from './jump-back-in/JumpBackInSection';

type HomeSectionsProps = {
  /** The switched-on sections above the feed, in the climber's order. */
  sectionIds: readonly HomeTopSectionId[];
  /**
   * False until Home is first focused. Every tab mounts at launch, and the cards
   * wait for that first visit, so launching on Climbs costs Home nothing.
   * Until then the ones at the top have boxes in their places (`HomeSectionPlaces`).
   */
  cardsReady: boolean;
  /** False until the home board has resolved, so a cold start asks Fresh beta once. */
  boardReady: boolean;
  /** Fresh beta's board: the home board, the one on Jump back in's card. Null is every board. */
  betaBoard: Pick<UserBoard, 'boardType' | 'layoutId' | 'angle'> | null;
};

/**
 * Home's sections above the feed. Only the switched-on ones mount, so a hidden
 * section never starts its queries. Each one subscribes to its own data, so a
 * poll never rebuilds the list header around them. One question is asked whatever
 * is switched on: whether Fresh beta belongs on Home by default (`FreshBetaGate`).
 */
export const HomeSections = memo(function HomeSections({
  sectionIds,
  cardsReady,
  boardReady,
  betaBoard,
}: HomeSectionsProps) {
  if (!cardsReady) {
    return <HomeSectionPlaces sectionIds={sectionIds} />;
  }
  // Climb later leaves out the climbs Back to your projects shows, while it is on Home.
  const projectsShow = sectionIds.includes('projects');
  const beta = {
    boardType: betaBoard?.boardType ?? null,
    layoutId: betaBoard?.layoutId ?? null,
    angle: betaBoard?.angle,
    enabled: boardReady,
  };
  const sections = sectionIds.map((sectionId) => {
    switch (sectionId) {
      case 'week':
        return <HomeWeekSection key={sectionId} />;
      case 'jumpBackIn':
        return (
          <JumpBackInSection key={sectionId} crewIsAsked={sectionIds.includes('rings')} projectsShow={projectsShow} />
        );
      case 'projectBeta':
        return <HomeProjectBetaSection key={sectionId} />;
      case 'boardWeek':
        return <HomeBoardWeekSection key={sectionId} />;
      case 'gym':
        return <HomeGymSection key={sectionId} />;
      case 'session':
        return <HomeSessionSection key={sectionId} />;
      case 'projects':
        return <HomeProjectsSection key={sectionId} />;
      case 'climbLater':
        return <HomeClimbLaterSection key={sectionId} projectsShow={projectsShow} />;
      case 'newBenchmarks':
        return <HomeNewBenchmarksSection key={sectionId} />;
      case 'playlists':
        return <HomePlaylistsSection key={sectionId} />;
      case 'rings':
        return <HomeCrewRingsSection key={sectionId} />;
      case 'beta':
        return <HomeBetaSection key={sectionId} {...beta} />;
      default:
        // A new top section stops compiling here until it gets a case. At run
        // time it draws nothing.
        sectionId satisfies never;
        return null;
    }
  });
  return (
    <>
      <FreshBetaGate {...beta} />
      {sections}
    </>
  );
});
