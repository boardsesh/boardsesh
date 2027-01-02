import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryPage } from '../../dev/stories/StoryPage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { HomeStory } from '../home/Home.stories';
import type { HomeClimbTilesState } from '../home/jump-back-in/home-climb-tiles-model';
import { HomeClimbTilesView } from '../home/jump-back-in/HomeClimbTilesView';
import { HomeQuickTilesView } from '../home/jump-back-in/HomeQuickTilesView';
import { JumpBackInColumn } from '../home/jump-back-in/JumpBackInSection';
import { GymWifiRowView } from './GymWifiRowView';

// The Wi-Fi of the gym the climber is at, on Home under Climb and Session.

const noop = () => {};
const SLOTS = { climbLater: 'tile', atLevel: 'tile' } as const;
const ON_BOARD: HomeClimbTilesState = { kind: 'board', session: null, climbingHere: 0 };
/** 32 bytes, as long as a network's name can be, with nowhere to break it. */
const LONG_NAME = 'SouthernHighlandsClimbing_Guests';

type Shown = { ssid?: string; isJoining?: boolean; state?: HomeClimbTilesState; fontScale?: number };

function Column({ ssid = 'Sharma_Guest', isJoining = false, state = ON_BOARD, fontScale }: Shown) {
  return (
    <JumpBackInColumn>
      <HomeClimbTilesView
        state={state}
        onClimb={noop}
        onFindBoard={noop}
        onStartSession={noop}
        onOpenSession={noop}
        onRetry={noop}
        fontScale={fontScale}
      />
      <GymWifiRowView ssid={ssid} isJoining={isJoining} onJoin={noop} onDismiss={noop} />
      <HomeQuickTilesView
        slots={SLOTS}
        project={null}
        climbLaterCount={null}
        onOpenProject={noop}
        onOpenClimbLater={noop}
        onOpenAtLevel={noop}
        onOpenVideos={noop}
        fontScale={fontScale}
      />
    </JumpBackInColumn>
  );
}

const home = (name: string, shown: Shown = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  tab: 'home',
  readiness: 'layout',
  render: ({ onError }: StoryRenderControls) => (
    <HomeStory sections={<Column {...shown} />} state="empty" onError={onError} />
  ),
});

const stories: StoryModule = {
  title: 'Home / Gym Wi-Fi',
  stories: {
    default: home('At a gym that shares its Wi-Fi'),
    joining: home('Joining', { isJoining: true }),
    longName: home('The longest name there can be', { ssid: LONG_NAME }),
    sessionRunning: home('With a session running', {
      state: { kind: 'board', session: { sends: 14, partnerName: 'Alex R' }, climbingHere: 0 },
    }),
    noBoard: home('No board yet', { state: { kind: 'noBoard' } }),
    narrow: {
      name: '320 points wide, with the longest name',
      layout: 'fullscreen',
      render: () => (
        <NarrowPhone width={320}>
          <StoryPage ground="plain">
            <Column ssid={LONG_NAME} />
          </StoryPage>
        </NarrowPhone>
      ),
    },
    largeText: home('Large text (set the simulator to AX1)', { ssid: LONG_NAME, fontScale: 1.786 }),
  },
};
export default stories;
