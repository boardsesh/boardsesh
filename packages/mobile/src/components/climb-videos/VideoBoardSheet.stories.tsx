import { useCallback, useState } from 'react';
import { CREW_BOARD, HOME_WALL, HOMEWALL_SIZES, NAMED_BOARD } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { FilmedOn } from '../../lib/climb-videos/video-place';
import type { ClimbVideoWallSize } from '../../lib/video-post/climb-video-requests';
import { AlwaysDark } from '../../providers/theme-provider';
import VideoBoardSheet, { type VideoBoardSheetProps } from './VideoBoardSheet';

// "Change board": the boards of the climber, how big the wall was, or neither.

const noop = () => {};
const MINE = [NAMED_BOARD, CREW_BOARD, HOME_WALL];
const HOMEWALL = { boardName: 'kilter', layoutId: 8 };
const TENSION_ORIGINAL = { boardName: 'tension', layoutId: 9 };
/** The longest names there are. */
const TENSION_SIZES: readonly ClimbVideoWallSize[] = [
  { id: 1, label: 'Full Wall' },
  { id: 2, label: 'Half Kickboard' },
  { id: 3, label: 'No Kickboard' },
  { id: 4, label: 'Short' },
  { id: 5, label: 'Short & Narrow' },
];
const NOTHING: FilmedOn = { board: null, wallSize: null };

type Shown = Pick<VideoBoardSheetProps, 'boardName' | 'layoutId' | 'boards' | 'sizes'> & { now?: FilmedOn };

function BoardStory({ now: before = NOTHING, onReady, ...shown }: Shown & Pick<StoryRenderControls, 'onReady'>) {
  const [visible, setVisible] = useState(true);
  const [now, setNow] = useState(before);
  const close = useCallback(() => setVisible(false), []);
  return (
    <VideoBoardSheet
      {...shown}
      now={now}
      chosenUuid={now.board?.uuid ?? null}
      chosenSizeId={now.wallSize?.id}
      list="ready"
      visible={visible}
      onPick={(uuid) => setNow({ board: shown.boards.find((each) => each.uuid === uuid) ?? null, wallSize: null })}
      onPickSize={(id) => setNow({ board: null, wallSize: shown.sizes?.find((each) => each.id === id) ?? null })}
      onAskAgain={noop}
      onClose={close}
      onFullyDismissed={noop}
      onPresented={onReady}
    />
  );
}

const sheet = (name: string, props: Shown): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady }) => (
    <AlwaysDark>
      <BoardStory {...props} onReady={onReady} />
    </AlwaysDark>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Which board',
  stories: {
    boardsAndSizes: sheet('Boards and sizes', {
      ...HOMEWALL,
      boards: MINE,
      sizes: HOMEWALL_SIZES,
      now: { board: NAMED_BOARD, wallSize: null },
    }),
    sizesOnly: sheet('No board of their own', {
      ...HOMEWALL,
      boards: [],
      sizes: HOMEWALL_SIZES,
      now: { board: null, wallSize: HOMEWALL_SIZES[0] },
    }),
    lostSize: sheet('A size that can’t be picked any more', {
      ...HOMEWALL,
      boards: MINE,
      sizes: HOMEWALL_SIZES.slice(0, 2),
      now: { board: null, wallSize: HOMEWALL_SIZES[2] },
    }),
    lostBoard: sheet('A board that can’t be picked any more', {
      ...HOMEWALL,
      boards: [],
      sizes: HOMEWALL_SIZES,
      now: { board: NAMED_BOARD, wallSize: null },
    }),
    oneSize: sheet('A layout with one size', {
      ...HOMEWALL,
      boards: MINE,
      sizes: null,
      now: { board: NAMED_BOARD, wallSize: null },
    }),
    longNames: sheet('Long names of sizes', {
      ...TENSION_ORIGINAL,
      boards: [HOME_WALL],
      sizes: TENSION_SIZES,
      now: { board: null, wallSize: TENSION_SIZES[4] },
    }),
  },
};
export default stories;
