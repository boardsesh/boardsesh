import { useCallback, type ReactNode } from 'react';
import { View } from 'react-native';
import type { GymArrivalEvidence } from '@boardsesh/analytics';
import type { UserBoard } from '@boardsesh/shared-schema';
import { StoryHomeBoardPill } from '../../dev/fixtures/home-board-pill';
import {
  STORY_ARRIVAL_GYM,
  STORY_ARRIVAL_KILTER,
  STORY_ARRIVAL_MOONS,
  STORY_SWITCHER_BIG_GYM,
  STORY_SWITCHER_GARAGE,
  STORY_SWITCHER_KILTER,
  STORY_SWITCHER_OWN,
} from '../../dev/fixtures/home-board-switcher';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryFixedFooterBottom } from '../../dev/stories/use-story-bottom-inset';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { spacing } from '../../theme/tokens';
import { ClimbsStory } from '../climbs/Climbs.stories';
import { homeBoardSummary } from '../home/board-pill/home-board-summary';
import { describeGymBoards, homeSwitcherBoards } from '../home/board-switcher/home-switcher-boards';
import { HomeBoardSwitcherSheetView } from '../home/board-switcher/HomeBoardSwitcherSheetView';
import { HomeStory } from '../home/Home.stories';
import { HomeClimbTilesView } from '../home/jump-back-in/HomeClimbTilesView';
import { HomeQuickTilesView } from '../home/jump-back-in/HomeQuickTilesView';
import { JumpBackInColumn } from '../home/jump-back-in/JumpBackInSection';
import { ArrivalCardFrame } from './ArrivalCardFrame';
import { ArrivalUndoBarView } from './ArrivalUndoBarView';
import { GymArrivalCardView } from './GymArrivalCardView';

// The climber's board is the Kilter at Sharma Climbing Gavà, and they are at Climbat La Foixarda.

const noop = () => {};
const NO_ANGLES = {};
const SLOTS = { climbLater: 'tile', atLevel: 'tile' } as const;
const LONG_GYM = 'Southern Highlands Climbing and Bouldering Gym Bowral';
const PILL_AFTER = <StoryHomeBoardPill state={{ kind: 'board', summary: homeBoardSummary(STORY_ARRIVAL_KILTER) }} />;
/** Long enough for any capture. */
const STAYS_MS = 600_000;
const OFFER = {
  board: STORY_ARRIVAL_KILTER,
  previous: STORY_SWITCHER_KILTER,
  place: { gymName: STORY_ARRIVAL_KILTER.gymName ?? null },
  nonce: 1,
};

type Shown = { boards?: UserBoard[]; gymName?: string | null; evidence?: GymArrivalEvidence; fontScale?: number };

function StoryCard({
  boards = [STORY_ARRIVAL_KILTER],
  gymName = STORY_ARRIVAL_KILTER.gymName ?? null,
  evidence = 'serial',
  fontScale,
  onReady,
  onError,
}: Shown & Partial<StoryRenderControls>) {
  const onArtReadinessChange = useCallback(
    (readiness: BoardArtReadiness) => {
      if (readiness === 'ready') {
        onReady?.();
      }
      if (readiness === 'failed') {
        onError?.(new Error('Story board art failed to render'));
      }
    },
    [onReady, onError],
  );
  return (
    <GymArrivalCardView
      gymName={gymName}
      boards={describeGymBoards(boards, NO_ANGLES)}
      evidence={evidence}
      onSwitch={noop}
      onDismiss={noop}
      onArtReadinessChange={onArtReadinessChange}
      fontScale={fontScale}
    />
  );
}

const climbTiles = (isClimbTonal: boolean) => (
  <JumpBackInColumn>
    <HomeClimbTilesView
      state={{ kind: 'board', session: null, climbingHere: 0 }}
      onClimb={noop}
      onFindBoard={noop}
      onStartSession={noop}
      onOpenSession={noop}
      onRetry={noop}
      isClimbTonal={isClimbTonal}
    />
    <HomeQuickTilesView
      slots={SLOTS}
      project={null}
      climbLaterCount={null}
      onOpenProject={noop}
      onOpenClimbLater={noop}
      onOpenAtLevel={noop}
      onOpenVideos={noop}
    />
  </JumpBackInColumn>
);

function HomeWithCard({ onReady, onError, ...shown }: Shown & StoryRenderControls) {
  return (
    <HomeStory
      arrival={
        <ArrivalCardFrame place="home">
          <StoryCard {...shown} onReady={onReady} onError={onError} />
        </ArrivalCardFrame>
      }
      sections={climbTiles(true)}
      state="empty"
      onError={onError}
    />
  );
}

/** Over a page of the app, above its tab bar. */
function WithUndo({ children }: { children: ReactNode }) {
  const bottom = useStoryFixedFooterBottom() + spacing[2];
  return (
    <View style={{ flex: 1 }}>
      {children}
      <ArrivalUndoBarView offer={OFFER} visible duration={STAYS_MS} bottom={bottom} onUndo={noop} onDismiss={noop} />
    </View>
  );
}

const ASKED = homeSwitcherBoards({
  anchor: STORY_SWITCHER_KILTER,
  currentUuid: STORY_SWITCHER_KILTER.uuid,
  currentAngle: STORY_SWITCHER_KILTER.angle,
  gymBoards: STORY_ARRIVAL_GYM,
  isGymLoading: false,
  ownBoards: STORY_SWITCHER_OWN,
  rememberedAngles: NO_ANGLES,
  matches: { gymName: STORY_ARRIVAL_KILTER.gymName ?? null, boards: STORY_ARRIVAL_MOONS },
});

function AskSheet({ onReady, onError }: StoryRenderControls) {
  return (
    <>
      <HomeStory sections={climbTiles(true)} state="empty" onError={onError} />
      <HomeBoardSwitcherSheetView
        visible
        isAsking
        boards={ASKED}
        isLoadingOwn={false}
        hasMoreOwn={false}
        note={null}
        error={null}
        onSelect={noop}
        onClose={noop}
        onOpenPicker={noop}
        onSignIn={noop}
        onRetry={noop}
        onFullyDismissed={noop}
        onPresented={onReady}
      />
    </>
  );
}

const card = (name: string, shown: Shown = {}): ComponentStory => ({
  name,
  readiness: 'explicit',
  render: (controls) => <StoryCard {...controls} {...shown} />,
});
/** Several covers, which report nothing of their own. */
const choice = (name: string, shown: Shown): ComponentStory => ({ name, render: () => <StoryCard {...shown} /> });
const home = { layout: 'fullscreen', tab: 'home' } as const;
const climbs = { layout: 'fullscreen', tab: 'climbs', readiness: 'explicit' } as const;

const stories: StoryModule = {
  title: 'Home / Gym arrival',
  stories: {
    home: {
      ...home,
      name: 'Home at another gym: the card, and Climb less filled',
      readiness: 'explicit',
      render: (controls) => <HomeWithCard {...controls} />,
    },
    homeSeveral: {
      ...home,
      name: 'Home where several boards fit',
      readiness: 'layout',
      render: (controls) => <HomeWithCard {...controls} boards={STORY_ARRIVAL_MOONS} evidence="box_and_gps" />,
    },
    card: card('Heard over Bluetooth'),
    cardGps: card('Found by position alone', { evidence: 'gps' }),
    cardHomeWall: card('A wall at no gym', { boards: [STORY_SWITCHER_GARAGE], gymName: null }),
    cardLongGym: card('A gym with a long name', { gymName: LONG_GYM }),
    cardLargeText: card('Large text: Switch under the words (set the simulator to AX1)', { fontScale: 1.786 }),
    cardSeveral: choice('Two boards fit', { boards: STORY_ARRIVAL_MOONS, evidence: 'box_and_gps' }),
    cardSeveralLargeText: choice('Two boards with large text: under each other (set the simulator to AX1)', {
      boards: STORY_ARRIVAL_MOONS,
      evidence: 'box_and_gps',
      fontScale: 1.786,
    }),
    cardMany: choice('More boards than fit side by side', { boards: STORY_SWITCHER_BIG_GYM, evidence: 'gps' }),
    climbs: {
      ...climbs,
      name: 'Above a climb list that is in use',
      render: ({ onReady, onError }) => (
        <ClimbsStory
          scene="populated"
          listHeader={
            <ArrivalCardFrame place="climbs">
              <StoryCard onError={onError} />
            </ArrivalCardFrame>
          }
          onReady={onReady}
          onError={onError}
        />
      ),
    },
    askSheet: {
      ...home,
      name: 'Which board? The boards that fit lead the sheet',
      readiness: 'explicit',
      render: (controls) => <AskSheet {...controls} />,
    },
    undo: {
      ...climbs,
      name: 'Climbs after the switch, with Undo',
      render: ({ onReady, onError }) => (
        <WithUndo>
          <ClimbsStory scene="populated" onReady={onReady} onError={onError} />
        </WithUndo>
      ),
    },
    undoHome: {
      ...home,
      name: 'Home after Switch on the card, with Undo',
      readiness: 'layout',
      render: ({ onError }) => (
        <WithUndo>
          <HomeStory boardPill={PILL_AFTER} sections={climbTiles(false)} state="empty" onError={onError} />
        </WithUndo>
      ),
    },
  },
};
export default stories;
