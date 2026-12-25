import type { ComponentProps } from 'react';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { PlayerScene } from '../../dev/stories/PlayerScene';
import type { StoryModule } from '../../dev/stories/types';

// Climb later in the climb player (#6002): the bookmark in the place the heart had,
// in each state of the wall button, which has its row to itself. Then
// what the top bar says after a tap.

type Scene = Omit<ComponentProps<typeof PlayerScene>, 'onReady' | 'onError' | 'videoPlaying'>;

const SCENES: Record<string, Scene> = {
  connect: { state: 'disconnected' },
  connectSaved: { state: 'disconnected', climbLater: { isSaved: true } },
  putOnBoard: { state: 'previewUnlinked' },
  putOnBoardSaved: { state: 'previewUnlinked', climbLater: { isSaved: true } },
  // A friend's phone holds the board, and this climb is not on it yet.
  putOnFriendsBoard: { state: 'crew' },
  switchBoard: { state: 'otherBoard', isLinked: false, fixture: STORY_BOARDS['tension-2-mirror'] },
  connected: { state: 'lit' },
  connectedSaved: { state: 'lit', climbLater: { isSaved: true } },
  noBoard: { state: 'noBoard' },
  sprayWall: { state: 'lit', fixture: STORY_BOARDS['spray-liz'] },
  bulb: { state: 'disconnected', boardControl: 'lightbulb' },
  // Beside a MiniPlayer that has the first row, the bookmark included: the open Duo's pane, an iPad.
  besideMiniPlayer: { state: 'disconnected', miniPlayerMirrors: true },
  besideMiniPlayerConnected: { state: 'lit', miniPlayerMirrors: true },
  besideMiniPlayerNoBoard: { state: 'noBoard', miniPlayerMirrors: true },
  // The place is held while the list loads, and greyed out on a server without one.
  loading: { state: 'disconnected', climbLater: { isLoading: true } },
  unsupported: { state: 'disconnected', climbLater: { isUnsupported: true } },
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
