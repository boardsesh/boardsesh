import { useMemo, useState, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { FLAT_STILL } from '../../dev/fixtures/videos';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryClimbRows } from '../../dev/stories/use-story-climb-rows';
import type { AttemptProject } from '../../lib/attempts/types';
import { climbChoices, type ClimbChoice } from '../../lib/which-climb/climb-choices';
import { foundClimbs, suggestedClimbs, type WhichClimbItem } from '../../lib/which-climb/which-climb-list';
import type { SearchedBoard } from '../../lib/which-climb/searched-boards';
import { AlwaysDark } from '../../providers/theme-provider';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { AskAngleView } from './AskAngle';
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
};

function ListStory({ title = 'Which climb?', items, name = '', isOffline = false, ...controls }: ListStoryProps) {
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

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: storyColors.ground } });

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
    angle: { name: 'At which angle?', layout: 'fullscreen', render: () => <AngleStory /> },
  },
} satisfies StoryModule;
