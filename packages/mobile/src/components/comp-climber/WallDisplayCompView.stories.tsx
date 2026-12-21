import { useMemo } from 'react';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations';
import { STORY_BOARD } from '../../dev/fixtures/climbs';
import {
  STORY_COMP_BREAK,
  STORY_COMP_FINISHED,
  STORY_COMP_LIVE,
  STORY_SERVER_NOW_MS,
} from '../../dev/fixtures/comp-live';
import type { StoryModule } from '../../dev/stories/types';
import { buildCompViewerModel } from '../../lib/comps/comp-viewer-model';
import type { CompBoard } from '../comp-setup/use-comp-board';
import { WallDisplayCompView } from './WallDisplayCompView';

// The iPad wall display while its board runs a comp (epic #8916, slice 7),
// read from across the gym. Open it on an iPad: the layout is full screen.

const STORY_COMP_BOARD: CompBoard = {
  boardName: STORY_BOARD.boardName,
  layoutId: STORY_BOARD.layoutId,
  sizeId: STORY_BOARD.sizeId,
  setIds: STORY_BOARD.setIds,
};

function Display({ snapshot }: { snapshot: CompLiveSnapshot }) {
  const model = useMemo(
    () => buildCompViewerModel({ comp: null, snapshot, myEntries: [], nowMs: STORY_SERVER_NOW_MS }),
    [snapshot],
  );
  return model ? <WallDisplayCompView model={model} board={STORY_COMP_BOARD} /> : null;
}

const stories: StoryModule = {
  title: 'Comps / Wall display',
  stories: {
    live: {
      name: 'Live: the climb, who is up, both divisions',
      layout: 'fullscreen',
      render: () => <Display snapshot={STORY_COMP_LIVE} />,
    },
    break: { name: 'Break', layout: 'fullscreen', render: () => <Display snapshot={STORY_COMP_BREAK} /> },
    finished: {
      name: 'Finished: podiums',
      layout: 'fullscreen',
      render: () => <Display snapshot={STORY_COMP_FINISHED} />,
    },
  },
};
export default stories;
