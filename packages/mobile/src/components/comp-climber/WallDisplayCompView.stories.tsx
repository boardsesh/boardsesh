import { useMemo } from 'react';
import { buildCompScreenModel } from '@boardsesh/kiosk';
import { SANDBOX_BOARD, buildCompScreenFixture, type CompScreenFixtureName } from '@boardsesh/kiosk/comp-fixtures';
import type { StoryModule } from '../../dev/stories/types';
import { wallDisplayCompModel } from '../../lib/comps/comp-screen-model';
import type { CompBoard } from '../comp-setup/use-comp-board';
import { WallDisplayCompView } from './WallDisplayCompView';

// The iPad wall display while its board runs a comp (#8971), read from across
// the gym. The stories draw the web kiosk's own fixtures (the Sandbox comp on
// a Tension Board 2), so the iPad and the TV show the same moments. Open them
// on an iPad: the layout is full screen, and a split as narrow as 320 pt
// stacks the columns. The fixtures build their times in the machine's zone,
// so the screens read them in the phone's zone and show the same clock times
// on any machine.

const SANDBOX_COMP_BOARD: CompBoard = {
  boardName: SANDBOX_BOARD.boardType,
  layoutId: SANDBOX_BOARD.layoutId,
  sizeId: SANDBOX_BOARD.sizeId,
  setIds: SANDBOX_BOARD.setIds.join(','),
};

function Display({ fixture }: { fixture: CompScreenFixtureName }) {
  const model = useMemo(() => {
    const { snapshot, now } = buildCompScreenFixture(fixture);
    return wallDisplayCompModel(buildCompScreenModel(snapshot, now));
  }, [fixture]);
  return model ? <WallDisplayCompView model={model} board={SANDBOX_COMP_BOARD} /> : null;
}

const stories: StoryModule = {
  title: 'Comps / Wall display',
  stories: {
    starting: {
      name: 'Starting: who is first up, the running order',
      layout: 'fullscreen',
      render: () => <Display fixture="category-starting" />,
    },
    live: {
      name: 'Live: the climb, who is up, the field',
      layout: 'fullscreen',
      render: () => <Display fixture="climb-live" />,
    },
    'live-call': {
      name: 'Live with a call',
      layout: 'fullscreen',
      render: () => <Display fixture="climb-live-call" />,
    },
    'final-four': {
      name: 'Final: four left, names a size up',
      layout: 'fullscreen',
      render: () => <Display fixture="climb-live-final-four" />,
    },
    break: { name: 'Break', layout: 'fullscreen', render: () => <Display fixture="break" /> },
    'category-finished': {
      name: 'Category over: podiums',
      layout: 'fullscreen',
      render: () => <Display fixture="category-finished" />,
    },
    finished: {
      name: 'Comp over: every category',
      layout: 'fullscreen',
      render: () => <Display fixture="comp-finished" />,
    },
  },
};
export default stories;
