import { memo } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { LiveSessionsRail } from '../live-sessions/LiveSessionsRail';
import type { HomeTopSectionId } from '../../lib/home-sections';
import { FreshBetaGate } from './FreshBetaGate';
import { HomeBetaSection } from './HomeBetaSection';
import { HomeClimbLaterSection } from './HomeClimbLaterSection';
import { HomeNewBenchmarksSection } from './HomeNewBenchmarksSection';
import { HomePlaylistsSection } from './HomePlaylistsSection';
import { HomeProjectsSection } from './HomeProjectsSection';
import { HomeSessionSection } from './HomeSessionSection';
import { HomeWeekSection } from './HomeWeekSection';

type HomeSectionsProps = {
  /** The switched-on sections above the feed, in the climber's order. */
  sectionIds: readonly HomeTopSectionId[];
  /**
   * False until Home is first focused. Every tab mounts at launch, and the cards
   * wait for that first visit, so launching on Climbs costs Home nothing.
   */
  cardsReady: boolean;
  /** The crew row's and New benchmarks' scope: the selected board in gym mode, null in crew mode. */
  liveBoardUuid: string | null;
  /** False until Home's scope has settled, so a cold start fetches the crew row and Fresh beta once. */
  liveEnabled: boolean;
  /** Fresh beta's board: Home's selected board, in either mode. Null is every board. */
  betaBoard: Pick<UserBoard, 'boardType' | 'layoutId' | 'angle'> | null;
  onInvite: (sessionId: string) => void;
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
  liveBoardUuid,
  liveEnabled,
  betaBoard,
  onInvite,
}: HomeSectionsProps) {
  // Until it has the board card (#9611), Jump back in is the Session card. A
  // climber who put Session on Home has that card there, so it is drawn once.
  const sessionShows = sectionIds.includes('session');
  // That card offers Start, so the crew row doesn't offer it a second time.
  const startShows = sessionShows || sectionIds.includes('jumpBackIn');
  // Climb later leaves out the climbs Back to your projects shows, while it is on Home.
  const projectsShow = sectionIds.includes('projects');
  const beta = {
    boardType: betaBoard?.boardType ?? null,
    layoutId: betaBoard?.layoutId ?? null,
    angle: betaBoard?.angle,
    enabled: liveEnabled,
  };
  const sections = sectionIds.map((sectionId) => {
    switch (sectionId) {
      case 'week':
        return cardsReady ? <HomeWeekSection key={sectionId} /> : null;
      case 'jumpBackIn':
        return cardsReady && !sessionShows ? <HomeSessionSection key={sectionId} isJumpBackIn /> : null;
      // Not built yet (`HOME_SECTIONS_NOT_BUILT`).
      case 'projectBeta':
      case 'boardWeek':
      case 'gym':
        return null;
      case 'session':
        return cardsReady ? <HomeSessionSection key={sectionId} /> : null;
      case 'projects':
        return cardsReady ? <HomeProjectsSection key={sectionId} /> : null;
      case 'climbLater':
        return cardsReady ? <HomeClimbLaterSection key={sectionId} projectsShow={projectsShow} /> : null;
      case 'newBenchmarks':
        return cardsReady ? (
          <HomeNewBenchmarksSection key={sectionId} boardUuid={liveBoardUuid} enabled={liveEnabled} />
        ) : null;
      case 'playlists':
        return cardsReady ? <HomePlaylistsSection key={sectionId} /> : null;
      // Climbing now, until the crew rings replace it (#9611). The rail mounts as it always has and holds its own reads on `liveEnabled`.
      case 'rings':
        return (
          <LiveSessionsRail
            key={sectionId}
            boardUuid={liveBoardUuid}
            enabled={liveEnabled}
            onInvite={onInvite}
            showStartPrompt={!startShows}
          />
        );
      case 'beta':
        return cardsReady ? <HomeBetaSection key={sectionId} {...beta} /> : null;
      default:
        // A new top section stops compiling here until it gets a case. At run
        // time it draws nothing.
        sectionId satisfies never;
        return null;
    }
  });
  return (
    <>
      {cardsReady ? <FreshBetaGate {...beta} /> : null}
      {sections}
    </>
  );
});
