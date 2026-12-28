import { useMemo, useState, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buildHoldFilterOptions } from '@boardsesh/climb-filters';
import type { HoldsFilter } from '@boardsesh/shared-schema';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { FLAT_STILL } from '../../dev/fixtures/videos';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryClimbRows } from '../../dev/stories/use-story-climb-rows';
import { getCreateBoardHolds, parseSetIdsParam } from '../../lib/create-board-holds';
import type { AttemptProject } from '../../lib/attempts/types';
import { fitFrame, type LineUp } from '../../lib/which-climb/board-line-up';
import { climbChoices, type ClimbChoice } from '../../lib/which-climb/climb-choices';
import { cornerHolds } from '../../lib/which-climb/corner-holds';
import { foundClimbs, suggestedClimbs, type WhichClimbItem } from '../../lib/which-climb/which-climb-list';
import type { SearchedBoard } from '../../lib/which-climb/searched-boards';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { AskAngleView } from './AskAngle';
import { BoardOverVideo, type HoldStep } from './holds/BoardOverVideo';
import { CornerGuide } from './holds/CornerGuide';
import { markLayers, toggleMark } from './holds/mark-layers';
import { useLineUp } from './holds/use-line-up';
import { VideoCard } from './VideoCard';
import { WhichClimbView } from './WhichClimbView';

// "Which climb?" for videos on this phone: while importing them, and to move them to another climb.

const noop = () => {};
const MINUTE_MS = 60_000;
/** By the phone's own clock, as the words over the list are. */
const FILMED_MS = new Date(2026, 9, 26, 18, 30).getTime();
const KILTER_ANGLES = Array.from({ length: 15 }, (_, step) => step * 5);
const NOTHING = {
  hasFailed: false,
  isLoadingMore: false,
  onEndReached: noop,
  onShowMore: noop,
  onRetry: noop,
} as const;
const BACK = { kind: 'back', onPress: noop } as const;
const GARAGE: SearchedBoard = {
  key: 'garage',
  name: 'Garage Board',
  config: { ...STORY_BOARD, setIds: STORY_BOARD.setIds },
};

const still = <Image source={{ uri: FLAT_STILL }} style={{ width: '100%', height: '100%' }} />;
const projectOf = (index: number, tickUuid: string | null = null): AttemptProject => {
  const { uuid: climbUuid, name: climbName } = STORY_CLIMBS[index];
  const { boardName, layoutId, angle } = STORY_BOARD;
  return { boardName, layoutId, climbUuid, climbName, angle, isMirror: false, tickUuid, sessionId: null };
};
const logged = (index: number, minutes: number) => {
  const tickAt = FILMED_MS + minutes * MINUTE_MS;
  return { project: projectOf(index, `tick-${index}-${minutes}`), wallAt: null, tickAt };
};
const lit = (index: number, minutes: number) => {
  return { project: projectOf(index), wallAt: FILMED_MS - minutes * MINUTE_MS, tickAt: null };
};
const recent = [lit(3, 3000)];

const Page = ({ children }: { children: ReactNode }) => {
  const { top } = useSafeAreaInsets();
  return (
    <AlwaysDark>
      <View style={[styles.page, { paddingTop: top }]}>{children}</View>
    </AlwaysDark>
  );
};

type ListStoryProps = StoryRenderControls & {
  title?: string;
  items: readonly WhichClimbItem[];
  name?: string;
  isOffline?: boolean;
  markCount?: number;
};

function ListStory({
  title = 'Which climb?',
  items,
  name = '',
  isOffline = false,
  markCount = 0,
  ...controls
}: ListStoryProps) {
  const [text, setText] = useState(name);
  const rows = useStoryClimbRows(controls);
  const list = useMemo(() => ({ ...NOTHING, items, state: 'ready' as const }), [items]);
  return (
    <Page>
      <WhichClimbView
        title={title}
        leading={BACK}
        video={<VideoCard still={still} title="6:30 – 6:34 PM" line="3 videos" />}
        isShared={false}
        text={text}
        onChangeText={setText}
        name={name}
        list={list}
        holds={{ count: markCount, onOpen: noop, onClear: noop }}
        isOffline={isOffline}
        isBusy={false}
        {...rows}
      />
    </Page>
  );
}

/** Nothing decided yet: a suggestion, the climb before it, and the rest of the session. */
const SUGGESTED: ClimbChoice[] = climbChoices({
  current: null,
  match: { suggested: logged(0, 2), candidates: [logged(0, 2)], next: logged(1, 40), session: [logged(2, 90)] },
  previous: null,
  recent,
});
/** It is on a climb, and another one was lit when it was filmed. */
const MOVING: ClimbChoice[] = climbChoices({
  current: projectOf(0),
  match: { suggested: lit(1, 1), candidates: [] },
  previous: projectOf(2),
  recent,
});
const OWN = { logs: [], hasMore: false, isLoadingMore: false };
const FOUND = foundClimbs(STORY_CLIMBS[0].name, SUGGESTED, OWN, [
  { board: GARAGE, climbs: STORY_CLIMBS.slice(1, 4), hasMore: true, isLoadingMore: false },
]);
const WITH_HOLDS = foundClimbs('', [], OWN, [
  { board: GARAGE, climbs: STORY_CLIMBS.slice(0, 2), hasMore: false, isLoadingMore: false },
]);
const suggested = suggestedClimbs(SUGGESTED, []);
const moving = suggestedClimbs(MOVING, []);
const onlyRecent = suggestedClimbs(climbChoices({ current: null, recent: [lit(0, 40), lit(1, 90)] }), []);

function AngleStory() {
  const [project, setProject] = useState(() => projectOf(0));
  return (
    <Page>
      <SheetTopBar
        title="Which climb?"
        leading={BACK}
        trailing={{ label: 'Done', kind: 'confirm', prominent: true, onPress: noop }}
      />
      <AskAngleView
        picture={still}
        when="6:30 PM"
        project={project}
        onChange={setProject}
        disabled={false}
        angles={KILTER_ANGLES}
        snapAngles={[]}
        canAdjust
      />
    </Page>
  );
}

const drawn = getCreateBoardHolds({ ...STORY_BOARD, setIds: parseSetIdsParam(STORY_BOARD.setIds) });
const STAGE = { width: 360, height: 480 };
const FRAME_HEIGHT = STAGE.height / STAGE.width;
/** From below and a bit from the left. */
const LINED_UP: LineUp = {
  board: drawn
    ? cornerHolds(drawn, STORY_BOARD.boardName, STORY_BOARD.layoutId).choices.map(([outermost]) => outermost)
    : [],
  frame: [
    [0.16, 0.2],
    [0.8, 0.26],
    [0.95, 1.15],
    [0.06, 1.2],
  ],
};

/** The board over a bare wall, because a story has no video. */
function HoldsStory({ step }: { step: HoldStep }) {
  const [marks, setMarks] = useState<HoldsFilter>({});
  const fit = useMemo(() => fitFrame(STAGE.width, STAGE.height, FRAME_HEIGHT), []);
  const { onSpot, onLineUp, ...guide } = useLineUp(GARAGE, drawn, FRAME_HEIGHT);
  const isLiningUp = step === 'lineUp';
  const layers = useMemo(
    () => (drawn ? markLayers(drawn.holdTargets, marks, buildHoldFilterOptions(STORY_BOARD.boardName)) : []),
    [marks],
  );
  return (
    <Page>
      <SheetTopBar title="Find by holds" leading={BACK} />
      <View style={styles.stage}>
        {drawn ? (
          <BoardOverVideo
            step={step}
            fit={fit}
            frameHeight={FRAME_HEIGHT}
            holds={drawn.holdTargets}
            lineUp={isLiningUp ? guide.lineUp : LINED_UP}
            layers={layers}
            label="Your video, with the holds of Garage Board"
            onSpot={onSpot}
            onLineUp={onLineUp}
            onHold={(hold) => setMarks((before) => toggleMark(before, hold, 'ANY', 'include'))}
          >
            <View style={styles.wall} />
          </BoardOverVideo>
        ) : null}
      </View>
      {drawn && isLiningUp ? (
        <View style={styles.guide}>
          <CornerGuide board={drawn} {...guide} />
        </View>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  /** Plywood. */
  wall: { flex: 1, backgroundColor: '#8A6F4E' },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  guide: { paddingBottom: spacing[8] },
});

export default {
  title: 'Your videos / Which climb',
  stories: {
    suggested: {
      name: 'Import: a suggestion, the next log and the session',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ListStory {...controls} items={suggested} />,
    },
    move: {
      name: 'Change climb: the one it is on, and what was lit',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ListStory {...controls} title="Change climb" items={moving} />,
    },
    search: {
      name: 'A search over offers and boards',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ListStory {...controls} name={STORY_CLIMBS[0].name} items={FOUND} />,
    },
    offline: {
      name: 'No signal: what this phone knows',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ListStory {...controls} items={onlyRecent} isOffline />,
    },
    marked: {
      name: 'The climbs with the holds they marked',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ListStory {...controls} items={WITH_HOLDS} markCount={5} />,
    },
    'line-up': { name: 'By holds: line up', layout: 'fullscreen', render: () => <HoldsStory step="lineUp" /> },
    mark: { name: 'By holds: mark', layout: 'fullscreen', render: () => <HoldsStory step="mark" /> },
    angle: { name: 'At which angle?', layout: 'fullscreen', render: () => <AngleStory /> },
  },
} satisfies StoryModule;
