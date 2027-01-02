import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { StoryClimbArtObserverProvider, StoryClimbThumbnail } from '../../dev/stories/StoryClimbRow';
import { useStoryArtReadiness } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { HomeStory } from './Home.stories';
import { HomeBoardWeekSectionView } from './board-week/HomeBoardWeekSection';
import type { BoardWeek } from './board-week/use-board-week';

const noop = () => {};
const { board, climbs } = STORY_BOARDS['kilter-homewall-7x10'];

type Row = BoardWeek['trending']['climbs'][number];

function row(index: number, reason: Partial<Row['reason']>): Row {
  const recorded = climbs[index % climbs.length];
  // The recording has three climbs, so New draws the same ones under uuids of its own.
  const climb = index < climbs.length ? recorded : { ...recorded, uuid: `${recorded.uuid}-${index}` };
  return {
    climb: { ...climb, boardType: board.boardName, layoutId: board.layoutId } as unknown as Row['climb'],
    reason: {
      climbUuid: climb.uuid,
      isNew: false,
      countKind: 'CLIMBERS',
      count: 9,
      usualCount: 2,
      sends: 5,
      firstAscentAt: null,
      topAngle: board.angle,
      grade: null,
      gradeSource: null,
      tag: 'IN_YOUR_RANGE',
      isSetterFollowed: false,
      followedClimberCount: 0,
      followedClimbers: [],
      ...reason,
    },
  };
}

const TRENDING = [
  row(0, {
    followedClimberCount: 3,
    followedClimbers: [{ id: 'alex', displayName: 'Alex', avatarUrl: null }],
  }),
  // Graded at another angle than the board's, so the card says which.
  row(1, { tag: 'YOUR_PROJECT', count: 6, topAngle: board.angle - 15 }),
  row(2, { tag: 'A_STEP_UP', countKind: 'ASCENTS', count: 24, usualCount: 8 }),
];
const NEW = [
  row(3, { isNew: true, countKind: 'ASCENTS', count: 12, usualCount: null }),
  row(4, { isNew: true, countKind: 'ASCENTS', count: 0, usualCount: null, isSetterFollowed: true, tag: null }),
  row(5, { isNew: true, countKind: 'ASCENTS', count: 4, usualCount: null, tag: 'AT_YOUR_BEST' }),
  // From four climbs up, New is two rows.
  row(6, { isNew: true, count: 3, usualCount: null, topAngle: board.angle - 15 }),
  row(7, { isNew: true, count: 2, usualCount: null }),
];

const listOf = (rows: Row[]) => ({
  step: 'WEEK_AT_LEVEL' as const,
  grades: null,
  totalCount: rows.length,
  climbs: rows,
});

type Props = StoryRenderControls & { trending: Row[]; fresh?: Row[] };
function BoardWeekStory({ onReady, onError, trending, fresh = NEW }: Props) {
  const week = {
    board: {
      boardType: board.boardName,
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds: board.setIds,
      angle: board.angle,
    },
    level: null,
    trending: listOf(trending),
    new: listOf(fresh),
  } as unknown as BoardWeek;
  const onDisplayed = useStoryArtReadiness(
    [...trending, ...fresh].map(({ climb }) => climb.uuid),
    onReady,
  );
  return (
    <HomeStory
      onError={onError}
      sections={
        <StoryClimbArtObserverProvider onDisplayed={onDisplayed} onError={onError}>
          <HomeBoardWeekSectionView week={week} onOpenClimb={noop} onOpenAll={noop} Thumbnail={StoryClimbThumbnail} />
        </StoryClimbArtObserverProvider>
      }
    />
  );
}

const page = { layout: 'fullscreen', tab: 'home', readiness: 'explicit' } as const;

const stories: StoryModule = {
  title: 'Home / This week on your board',
  stories: {
    both: {
      ...page,
      name: 'Trending and New',
      render: (controls) => <BoardWeekStory {...controls} trending={TRENDING} />,
    },
    'new-only': {
      ...page,
      name: 'New alone',
      render: (controls) => <BoardWeekStory {...controls} trending={[]} />,
    },
    'one-each': {
      ...page,
      name: 'One climb a list',
      render: (controls) => <BoardWeekStory {...controls} trending={TRENDING.slice(0, 1)} fresh={NEW.slice(0, 1)} />,
    },
  },
};
export default stories;
