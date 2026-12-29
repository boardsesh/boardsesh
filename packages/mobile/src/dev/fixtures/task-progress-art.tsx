import { useCallback, useMemo, type ReactNode } from 'react';
import { StoryFootage } from '../stories/StoryFootage';
import { STORY_BOARDS } from './boards';
import { useStoryArtReadiness } from '../stories/StoryPage';
import { useStoryPhotos } from '../stories/use-story-photos';
import type { StoryRenderControls } from '../stories/types';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { BoardThumbnail } from '../../components/boards/BoardThumbnail';

export type TaskStoryArt = {
  /** A spray wall photo standing in for a video still. */
  still: (shot: number) => ReactNode;
  /** The Kilter Original 12 x 12, with nothing lit. */
  board: ReactNode;
};

/** The pictures for the task stories. Reports ready once every one of them has painted. */
export function useTaskStoryArt(
  expected: readonly string[],
  { onReady, onError }: StoryRenderControls,
): TaskStoryArt | null {
  const photos = useStoryPhotos(onError);
  const painted = useStoryArtReadiness(expected, onReady);
  const thumbnailBoard = useMemo(() => {
    const { board } = STORY_BOARDS['kilter-original-12x12'];
    return { boardType: board.boardName, layoutId: board.layoutId, sizeId: board.sizeId, setIds: board.setIds };
  }, []);
  const handleBoard = useCallback(
    (readiness: BoardArtReadiness) => {
      if (readiness === 'ready') {
        painted('board');
      }
      if (readiness === 'failed') {
        onError(new Error('Story board art failed to render'));
      }
    },
    [painted, onError],
  );
  return useMemo(() => {
    if (!photos) {
      return null;
    }
    return {
      still: (shot: number) => <StoryFootage photos={photos} shot={shot} onDisplay={painted} onError={onError} />,
      board: <BoardThumbnail board={thumbnailBoard} size="regular" onArtReadinessChange={handleBoard} />,
    };
  }, [photos, painted, onError, thumbnailBoard, handleBoard]);
}
