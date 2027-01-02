import type { StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import { HomeStory } from '../Home.stories';
import type { HomeClimbTilesState } from './home-climb-tiles-model';
import { HomeClimbTilesView } from './HomeClimbTilesView';
import { HomeQuickTilesView } from './HomeQuickTilesView';
import { JumpBackInColumn } from './JumpBackInSection';

const noop = () => {};
const SLOTS = { climbLater: 'tile', atLevel: 'tile' } as const;

type StoryProps = Pick<StoryRenderControls, 'onError'> & { state: HomeClimbTilesState; fontScale?: number };

/** With the quick tiles under them, as they read as one grid. */
function ClimbTilesStory({ onError, state, fontScale }: StoryProps) {
  const sections = (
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
      <HomeQuickTilesView
        slots={SLOTS}
        playlist={null}
        climbLaterCount={null}
        onOpenPlaylist={noop}
        onOpenLogbook={noop}
        onOpenClimbLater={noop}
        onOpenAtLevel={noop}
        onOpenVideos={noop}
        fontScale={fontScale}
      />
    </JumpBackInColumn>
  );
  return <HomeStory sections={sections} state="empty" onError={onError} />;
}

const page = { layout: 'fullscreen', tab: 'home', readiness: 'layout' } as const;
const story = (name: string, state: HomeClimbTilesState, fontScale?: number) => ({
  ...page,
  name,
  render: ({ onError }: StoryRenderControls) => (
    <ClimbTilesStory onError={onError} state={state} fontScale={fontScale} />
  ),
});

const stories: StoryModule = {
  title: 'Home / Climb and Session',
  stories: {
    default: story('On a board', { kind: 'board', session: null, climbingHere: 0 }),
    'session-running': story('Session running with one other climber', {
      kind: 'board',
      session: { sends: 14, partnerName: 'Alex R' },
      climbingHere: 0,
    }),
    'session-no-sends': story('Session running, nothing sent yet', {
      kind: 'board',
      session: { sends: null, partnerName: null },
      climbingHere: 0,
    }),
    'climbing-here': story('Three climbers in a session on this board', {
      kind: 'board',
      session: null,
      climbingHere: 3,
    }),
    'no-board': story('No board yet', { kind: 'noBoard' }),
    failed: story('The stored board could not be read', { kind: 'failed' }),
    loading: story('The board is still being read', { kind: 'loading' }),
    'large-text': story(
      'Large text: one column (set the simulator to AX1)',
      { kind: 'board', session: { sends: 14, partnerName: null }, climbingHere: 0 },
      1.786,
    ),
  },
};
export default stories;
