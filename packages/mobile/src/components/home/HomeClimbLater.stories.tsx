import type { ReactNode } from 'react';
import { deriveProjects } from '@boardsesh/profile-stats';
import type { Climb } from '@boardsesh/queue';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { StoryClimbArtObserverProvider, StoryClimbThumbnail } from '../../dev/stories/StoryClimbRow';
import { useStoryArtReadiness } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { resolveDisplayGrade } from '../../lib/boardsesh-grade-display';
import { toQueueClimbs } from '../../lib/climb-types';
import { nowDate } from '../../lib/clock';
import { HomeStory } from './Home.stories';
import { HomeClimbLaterSectionView } from './HomeClimbLaterSection';
import { HomeProjectsSectionView } from './HomeProjectsSection';
import type { ClimbLaterShelfRow } from './use-climb-later-shelf';
import { projectKey, type ProjectClimbView } from './use-project-climbs';

const noop = () => {};

/** A climb saved on a story board, as `useClimbLaterShelf` hands it on. */
function savedOn(boardKey: string, { savedAngle, opensAt = savedAngle, gradedAt = opensAt }: SavedOptions) {
  const { board, climbs } = STORY_BOARDS[boardKey];
  const climb: Climb = {
    ...toQueueClimbs(climbs)[0],
    boardType: board.boardName,
    layoutId: board.layoutId,
    angle: opensAt,
    statsAngle: gradedAt,
  };
  return { climb, board: { ...board, angle: opensAt }, savedAngle } satisfies ClimbLaterShelfRow;
}
type SavedOptions = { savedAngle: number; opensAt?: number; gradedAt?: number };

/** The climber's Homewall is at 40 and the climb was saved at 25: it opens at 40. */
const ON_MY_BOARD = savedOn('kilter-homewall-7x10', { savedAngle: 25, opensAt: 40 });
/** Nobody logged it at 30, so its grade is from another angle and says so. */
const TENSION = savedOn('tension-2-mirror', { savedAngle: 30, gradedAt: 40 });
const MOONBOARD = savedOn('moonboard-2024', { savedAngle: 40 });
const THREE = [TENSION, ON_MY_BOARD, MOONBOARD];

const PROJECT_BOARD = STORY_BOARDS['kilter-homewall-7x10'];
/** Not the climb saved on this board above. */
const PROJECT_CLIMBS = PROJECT_BOARD.climbs.slice(1, 3);
const PROJECTS = deriveProjects(
  PROJECT_CLIMBS.map((climb, index): ActivityTick => ({
    climbedAt: `2026-12-1${index}T18:00:00.000Z`,
    status: 'attempt',
    difficulty: 20 + index,
    boardType: PROJECT_BOARD.board.boardName,
    climbUuid: climb.uuid,
    angle: PROJECT_BOARD.board.angle,
    climbName: climb.name,
    layoutId: PROJECT_BOARD.board.layoutId,
    attemptCount: 4 + index,
  })),
);
const PROJECT_VIEWS: ReadonlyMap<string, ProjectClimbView> = new Map(
  PROJECT_CLIMBS.map((climb) => {
    const { boardName, layoutId, sizeId, setIds } = PROJECT_BOARD.board;
    const boardConfig = {
      boardName,
      layoutId,
      sizeId,
      setIds: setIds.split(',').map(Number),
    };
    return [
      projectKey(boardName, climb.uuid),
      { name: climb.name, difficulty: null, frames: climb.frames, boardConfig },
    ];
  }),
);

type StoryProps = StoryRenderControls & {
  rows: readonly ClimbLaterShelfRow[];
  /** How many climbs the list holds. */
  total: number;
  besideProjects?: boolean;
  /** On Home, with its header and the feed under it. */
  onHome?: boolean;
};

function ClimbLaterStory({ onReady, onError, rows, total, besideProjects = false, onHome = false }: StoryProps) {
  const { gradeFormat } = useGradeFormat();
  const expected = [
    ...rows.map(({ climb }) => climb.uuid),
    ...(besideProjects ? PROJECTS.map(({ latest }) => latest.climbUuid) : []),
  ];
  const onDisplayed = useStoryArtReadiness(expected, onReady);
  const sections: ReactNode = (
    <StoryClimbArtObserverProvider onDisplayed={onDisplayed} onError={onError}>
      {besideProjects ? (
        <HomeProjectsSectionView
          projects={PROJECTS}
          climbViews={PROJECT_VIEWS}
          today={nowDate()}
          onOpenProject={noop}
          onOpenAll={noop}
          Thumbnail={StoryClimbThumbnail}
        />
      ) : null}
      <HomeClimbLaterSectionView
        shelf={{ rows, total }}
        resolveGrade={(climb, boardName) =>
          resolveDisplayGrade(climb, { useBoardseshGrades: false, gradeFormat, boardName })
        }
        onOpenClimb={noop}
        onOpenAll={noop}
        Thumbnail={StoryClimbThumbnail}
      />
    </StoryClimbArtObserverProvider>
  );
  return onHome ? <HomeStory sections={sections} onError={onError} /> : sections;
}

const page = { layout: 'fullscreen', tab: 'home', readiness: 'explicit' } as const;

const stories: StoryModule = {
  title: 'Home / Climb later',
  stories: {
    one: {
      ...page,
      name: 'One climb saved',
      render: (controls) => <ClimbLaterStory {...controls} rows={[ON_MY_BOARD]} total={1} onHome />,
    },
    three: {
      ...page,
      name: 'Three climbs on three boards',
      render: (controls) => <ClimbLaterStory {...controls} rows={THREE} total={3} onHome />,
    },
    'many-beside-projects': {
      ...page,
      name: 'Twelve saved, under Back to your projects',
      render: (controls) => <ClimbLaterStory {...controls} rows={THREE} total={12} besideProjects onHome />,
    },
    'none-on-phone': {
      ...page,
      name: 'No signal, and none of the boards are on this phone',
      readiness: 'layout',
      render: (controls) => <ClimbLaterStory {...controls} rows={[]} total={5} onHome />,
    },
  },
};
export default stories;
