import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { GymPickRow } from '@boardsesh/graphql/operations';
import type { Climb } from '@boardsesh/shared-schema';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { DISCOVER_STORY_COVER_CLIMBS } from '../../dev/fixtures/discover-covers';
import { StoryClimbArtObserverProvider, StoryClimbRow, StoryClimbThumbnail } from '../../dev/stories/StoryClimbRow';
import { StoryBoardFixtureContext } from '../../dev/stories/story-board-fixture';
import { StoryPage, useStoryArtReadiness } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { spacing } from '../../theme/tokens';
import { ClimbsGymPicksShelf } from '../climbs/ClimbsGymPicksShelf';
import { ClimbLaterShelfView, type ClimbLaterShelfClimb } from './ClimbLaterShelfView';

const noop = () => {};
const HOMEWALL = STORY_BOARDS['kilter-homewall-7x10'].board;
const SHELF_BOARD = {
  boardName: HOMEWALL.boardName,
  layoutId: HOMEWALL.layoutId,
  sizeId: HOMEWALL.sizeId,
  setIds: HOMEWALL.setIds,
  label: 'Kilter Homewall',
};

/** Real Homewall climbs, by their key in the Discover covers, with their real names and grades at 40°. */
const SAVED = [
  { cover: 'q2', name: 'Heat Wave', grade: 'V6' },
  { cover: 'q3', name: 'Guessing Games', grade: 'V4' },
  { cover: 'q6', name: 'Half Mast', grade: 'V3', savedAngle: 45 },
  { cover: 'p1', name: 'Angel Eyes', grade: 'V5' },
  { cover: 'p5', name: 'daisy', grade: 'V5' },
  { cover: 'n4', name: 'Small Scene', grade: 'V6' },
] as const;
const LISTED = [
  { cover: 'p2', name: 'Gone sledding', difficulty: '5a/V1' },
  { cover: 'n1', name: 'whampoa market', difficulty: '5c/V2' },
  { cover: 'p3', name: 'Lightest Pair of Shorts', difficulty: '6b/V4' },
  { cover: 'n2', name: 'Hot Beers', difficulty: '6c/V5' },
] as const;

const coverClimb = (cover: string) => DISCOVER_STORY_COVER_CLIMBS[cover][0];

const SHELF_CLIMBS: readonly ClimbLaterShelfClimb[] = SAVED.map((climb) => ({
  uuid: coverClimb(climb.cover).uuid,
  name: climb.name,
  frames: coverClimb(climb.cover).frames,
  mirrored: false,
  gradeLabel: climb.grade,
  savedAngle: 'savedAngle' in climb ? climb.savedAngle : null,
}));

const ROWS: readonly Climb[] = LISTED.map(({ cover, name, difficulty }) => ({
  uuid: coverClimb(cover).uuid,
  name,
  frames: coverClimb(cover).frames,
  layoutId: HOMEWALL.layoutId,
  boardType: HOMEWALL.boardName,
  angle: HOMEWALL.angle,
  setter_username: '',
  ascensionist_count: 0,
  difficulty,
  quality_average: '0',
  stars: 0,
  difficulty_error: '0',
  benchmark_difficulty: null,
}));

const LIST_FIXTURE = {
  board: { ...HOMEWALL, boardType: HOMEWALL.boardName, uuid: 'story-homewall', name: SHELF_BOARD.label },
  climbs: [...ROWS],
  label: SHELF_BOARD.label,
};

const GYM_PICKS: readonly GymPickRow[] = (
  [
    { uuid: 'warm-up', name: 'Warm up here', cover: 'q5', climbCount: 12, low: 13, high: 16 },
    { uuid: 'first-visit', name: 'First visit', cover: 'q1', climbCount: 20, low: 16, high: 20 },
    { uuid: 'house-classics', name: 'House classics', cover: 'n5', climbCount: 31, low: 18, high: 24 },
  ] as const
).map(({ uuid, name, cover, climbCount, low, high }, position) => ({
  position,
  fitCount: null,
  angle: null,
  isVisibleToClimbers: true,
  shownToViewer: true,
  board: LIST_FIXTURE.board as unknown as GymPickRow['board'],
  playlist: {
    uuid,
    name,
    boardType: 'kilter',
    layoutId: HOMEWALL.layoutId,
    climbCount,
    gradeSummary: { gradedClimbCount: climbCount, p10Difficulty: low, p90Difficulty: high },
    coverClimbs: [coverClimb(cover)],
  },
}));

/** The cards a phone shows without scrolling: only their art can be waited for. */
const CARDS_ON_SCREEN = 3;

function ShelfOnClimbs({
  shown,
  fitCount,
  savedCount,
  below,
  onReady,
  onError,
}: Pick<StoryRenderControls, 'onReady' | 'onError'> & {
  shown: number;
  fitCount: number;
  savedCount: number;
  below?: ReactNode;
}) {
  const climbs = useMemo(() => SHELF_CLIMBS.slice(0, shown), [shown]);
  const expected = useMemo(() => [...climbs.slice(0, CARDS_ON_SCREEN), ...ROWS].map((climb) => climb.uuid), [climbs]);
  const onDisplayed = useStoryArtReadiness(expected, onReady);
  return (
    <StoryBoardFixtureContext.Provider value={LIST_FIXTURE}>
      <StoryClimbArtObserverProvider onDisplayed={onDisplayed} onError={onError}>
        <StoryPage ground="plain">
          <View style={styles.shelf}>
            <ClimbLaterShelfView
              climbs={climbs}
              fitCount={fitCount}
              savedCount={savedCount}
              board={SHELF_BOARD}
              onOpen={noop}
              onSeeAll={noop}
              onHide={noop}
              Thumbnail={StoryClimbThumbnail}
            />
          </View>
          {below}
          {ROWS.map((climb) => (
            <StoryClimbRow key={climb.uuid} climb={climb} />
          ))}
        </StoryPage>
      </StoryClimbArtObserverProvider>
    </StoryBoardFixtureContext.Provider>
  );
}

const story = (name: string, scene: Omit<Parameters<typeof ShelfOnClimbs>[0], 'onReady' | 'onError'>) => ({
  name,
  layout: 'fullscreen' as const,
  tab: 'climbs' as const,
  readiness: 'explicit' as const,
  render: ({ onReady, onError }: StoryRenderControls) => (
    <ShelfOnClimbs {...scene} onReady={onReady} onError={onError} />
  ),
});

const stories: StoryModule = {
  title: 'Screens / Climbs · Climb later',
  stories: {
    oneSave: story('One save', { shown: 1, fitCount: 1, savedCount: 1 }),
    threeSaves: story('Three saves', { shown: 3, fitCount: 3, savedCount: 3 }),
    sixtySaves: story('Sixty saves, 12 fit', { shown: 6, fitCount: 12, savedCount: 60 }),
    oneOfThreeFits: story('Three saves, one fits', { shown: 1, fitCount: 1, savedCount: 3 }),
    besideGymPicks: story('With the gym’s New here?', {
      shown: 3,
      fitCount: 3,
      savedCount: 3,
      below: <ClimbsGymPicksShelf picks={GYM_PICKS} gymName="Rock Cellar" onOpenPick={noop} onDismiss={noop} />,
    }),
  },
};
export default stories;

const styles = StyleSheet.create({
  // As `ClimbsClimbLaterShelf` places it on the list.
  shelf: { paddingTop: spacing[2] },
});
