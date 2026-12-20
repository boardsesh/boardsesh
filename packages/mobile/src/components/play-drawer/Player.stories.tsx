import { STORY_BOARDS } from '../../dev/fixtures/boards';
import type { StoryModule } from '../../dev/stories/types';
import { PlayerScene, type PlayerSceneState } from '../../dev/stories/PlayerScene';
const states: readonly PlayerSceneState[] = ['lit', 'preview', 'crew', 'dark', 'disconnected', 'busy'];
const stories: StoryModule = {
  title: 'Player',
  stories: Object.fromEntries([
    ...states.map((state) => [
      state,
      {
        name: state,
        layout: 'fullscreen' as const,
        readiness: 'explicit' as const,
        render: (controls: import('../../dev/stories/types').StoryRenderControls) => (
          <PlayerScene {...controls} state={state} />
        ),
      },
    ]),
    // #8510: the climber is at a Kilter; the climb is drawn on a spray wall.
    // The wall button says Switch to Spray wall, in the wall button's view, the
    // bulb's view, and with a workout's stage on the top bar.
    ...(
      [
        ['other-board', 'wallButton', false],
        ['other-board-lightbulb', 'lightbulb', false],
        ['other-board-workout', 'wallButton', true],
      ] as const
    ).map(([id, boardControl, workout]) => [
      id,
      {
        name: id,
        layout: 'fullscreen' as const,
        readiness: 'explicit' as const,
        render: (controls: import('../../dev/stories/types').StoryRenderControls) => (
          <PlayerScene
            {...controls}
            state="otherBoard"
            fixture={STORY_BOARDS['spray-liz']}
            boardControl={boardControl}
            workout={workout}
          />
        ),
      },
    ]),
    ...Object.entries(STORY_BOARDS).map(([id, fixture]) => [
      id,
      {
        name: id,
        layout: 'fullscreen' as const,
        readiness: 'explicit' as const,
        render: (controls: import('../../dev/stories/types').StoryRenderControls) => (
          <PlayerScene {...controls} fixture={fixture} />
        ),
      },
    ]),
  ]),
};
export default stories;
