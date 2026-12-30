import { useCallback, useMemo } from 'react';
import { STORY_BOARDS } from '../../../dev/fixtures/boards';
import type { StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import type { BoardArtReadiness } from '../../../lib/board-render/ready-board-art';
import { BoardThumbnail } from '../../boards/BoardThumbnail';
import { HomeStory } from '../Home.stories';
import { HomeBoardCardView } from './HomeBoardCardView';
import { homeBoardSummary, type HomeBoardCardState } from './home-board-card-model';
import { JumpBackInColumn } from './JumpBackInSection';

const noop = () => {};
const GYM_BOARD = { name: 'Kilter 12×12', detail: 'Blochaus · 40°' };

type StoryProps = Partial<StoryRenderControls> & { state: HomeBoardCardState; fixture?: string };

function BoardCardStory({ onReady, onError, state, fixture }: StoryProps) {
  const board = useMemo(() => {
    if (!fixture) {
      return null;
    }
    const { boardName, layoutId, sizeId, setIds } = STORY_BOARDS[fixture].board;
    return { boardType: boardName, layoutId, sizeId, setIds };
  }, [fixture]);
  const onArtReadinessChange = useCallback(
    (readiness: BoardArtReadiness) => {
      if (readiness === 'ready') {
        onReady?.();
      }
      if (readiness === 'failed') {
        onError?.(new Error(`Board art failed for ${fixture}`));
      }
    },
    [fixture, onReady, onError],
  );
  const card = (
    <JumpBackInColumn>
      <HomeBoardCardView
        state={state}
        thumbnail={
          board ? <BoardThumbnail board={board} size="large" onArtReadinessChange={onArtReadinessChange} /> : null
        }
        onClimb={noop}
        onSwitchBoard={noop}
        onFindBoard={noop}
        onStartSession={noop}
        onOpenSession={noop}
        onJoinHere={noop}
        onRetry={noop}
      />
    </JumpBackInColumn>
  );
  return <HomeStory sections={card} state="empty" onError={onError} />;
}

const page = { layout: 'fullscreen', tab: 'home', readiness: 'explicit' } as const;

const stories: StoryModule = {
  title: 'Home / Board card',
  stories: {
    default: {
      ...page,
      name: 'On a gym board',
      render: (controls) => (
        <BoardCardStory
          {...controls}
          fixture="kilter-original-12x12"
          state={{ kind: 'board', summary: GYM_BOARD, session: null, climbingHere: 0 }}
        />
      ),
    },
    'session-running': {
      ...page,
      name: 'Session running with one other climber',
      render: (controls) => (
        <BoardCardStory
          {...controls}
          fixture="kilter-original-12x12"
          state={{ kind: 'board', summary: GYM_BOARD, session: { sends: 14, partnerName: 'Alex R' }, climbingHere: 0 }}
        />
      ),
    },
    'climbing-here': {
      ...page,
      name: 'Three climbers in a session on this board',
      render: (controls) => (
        <BoardCardStory
          {...controls}
          fixture="kilter-original-12x12"
          state={{ kind: 'board', summary: GYM_BOARD, session: null, climbingHere: 3 }}
        />
      ),
    },
    'no-board': {
      ...page,
      name: 'No board yet',
      readiness: 'layout',
      render: () => <BoardCardStory state={{ kind: 'noBoard' }} />,
    },
    'unnamed-board': {
      ...page,
      name: 'Cold start with no signal: no name or gym yet',
      render: (controls) => (
        <BoardCardStory
          {...controls}
          fixture="kilter-original-12x12"
          state={{
            kind: 'board',
            summary: homeBoardSummary({
              name: '',
              boardType: 'kilter',
              gymName: null,
              sizeId: 10,
              sizeName: null,
              angle: 40,
            }),
            session: null,
            climbingHere: 0,
          }}
        />
      ),
    },
    'home-wall': {
      ...page,
      name: 'On a home wall',
      render: (controls) => (
        <BoardCardStory
          {...controls}
          fixture="kilter-homewall-7x10"
          state={{
            kind: 'board',
            summary: { name: "Marco's wall", detail: '7×10 · 35°' },
            session: null,
            climbingHere: 0,
          }}
        />
      ),
    },
  },
};
export default stories;
