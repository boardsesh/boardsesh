import type { ComponentProps } from 'react';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { PlayerScene } from '../../dev/stories/PlayerScene';
import type { StoryModule } from '../../dev/stories/types';
import { DEFAULT_PLAYER_BUTTONS } from '../../lib/player-buttons';

// Climb later in the climb player (#6002): the bookmark after the wall button
// in each state that has it, the button alone in its row, the climber's own
// button, and what the top bar says after a tap. The states without a bookmark
// are here too, to see that the row and the board keep their size.

type Scene = Omit<ComponentProps<typeof PlayerScene>, 'onReady' | 'onError' | 'videoPlaying'>;

// Last in the order, which is one of the two places beside Previous and next.
const OWN_BUTTON = {
  order: [...DEFAULT_PLAYER_BUTTONS.order.filter((id) => id !== 'climbLater'), 'climbLater' as const],
  visible: { ...DEFAULT_PLAYER_BUTTONS.visible, climbLater: true },
};

const SCENES: Record<string, Scene> = {
  connect: { state: 'disconnected', climbLater: {} },
  connectSaved: { state: 'disconnected', climbLater: { isSaved: true } },
  putOnBoard: { state: 'previewUnlinked', climbLater: {} },
  switchBoard: { state: 'otherBoard', isLinked: false, climbLater: {}, fixture: STORY_BOARDS['tension-2-mirror'] },
  noBoard: { state: 'noBoard', climbLater: {} },
  noBoardSaved: { state: 'noBoard', climbLater: { isSaved: true } },
  bulb: { state: 'disconnected', boardControl: 'lightbulb', climbLater: {} },
  ownButton: { state: 'disconnected', buttons: OWN_BUTTON, climbLater: { isSaved: true } },
  // Beside a MiniPlayer that has the first row: the open Duo's pane, an iPad.
  besideMiniPlayer: { state: 'disconnected', miniPlayerMirrors: true, climbLater: {} },
  besideMiniPlayerSaved: { state: 'disconnected', miniPlayerMirrors: true, climbLater: { isSaved: true } },
  besideMiniPlayerNoBoard: { state: 'noBoard', miniPlayerMirrors: true, climbLater: {} },
  // A friend's phone holds the board, and this climb is not on it yet.
  putOnFriendsBoard: { state: 'crew', climbLater: {} },
  // No bookmark: the board is lit, the list is not ready, a wall without lights.
  connected: { state: 'lit', climbLater: {} },
  notReady: { state: 'disconnected', climbLater: { isNotReady: true } },
  sprayWall: { state: 'lit', climbLater: {}, fixture: STORY_BOARDS['spray-liz'] },
  // The top bar after a tap.
  saidSaved: { state: 'disconnected', climbLater: { isSaved: true, news: 'saved' } },
  saidSavedInWorkout: { state: 'disconnected', workout: true, climbLater: { isSaved: true, news: 'saved' } },
  saidRemoved: { state: 'disconnected', climbLater: { news: 'removed' } },
  saidFailed: { state: 'disconnected', climbLater: { news: 'failed' } },
  saidNotRemoved: { state: 'disconnected', climbLater: { isSaved: true, news: 'notRemoved' } },
  saidFull: { state: 'disconnected', climbLater: { news: 'full' } },
};

const stories: StoryModule = {
  title: 'Climb later / In the player',
  stories: Object.fromEntries(
    Object.entries(SCENES).map(([key, scene]) => [
      key,
      {
        name: key,
        layout: 'fullscreen' as const,
        readiness: 'explicit' as const,
        render: (controls) => <PlayerScene {...controls} {...scene} />,
      },
    ]),
  ),
};
export default stories;
