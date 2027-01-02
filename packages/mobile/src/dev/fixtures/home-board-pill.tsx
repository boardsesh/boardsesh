import { useCallback, useMemo } from 'react';
import type { HomeBoardPillState } from '../../components/home/board-pill/use-home-board-pill-copy';
import { HomeBoardPillView } from '../../components/home/board-pill/HomeBoardPillView';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { STORY_BOARDS } from './boards';

const noop = () => {};

export const STORY_PILL_STATE: HomeBoardPillState = {
  kind: 'board',
  summary: { name: 'Kilter Original', place: 'Sharma Climbing Gavà', angle: '40°' },
};

/** The board in Home's bar, from a story board and with no live reads. */
export function StoryHomeBoardPill({
  state = STORY_PILL_STATE,
  fixture = 'kilter-original-12x12',
  isExpanded,
  onReady,
  onError,
}: {
  state?: HomeBoardPillState;
  fixture?: string;
  isExpanded?: boolean;
  /** The board's picture is drawn. */
  onReady?: () => void;
  onError?: (error: unknown) => void;
}) {
  const hasBoard = state.kind === 'board';
  const board = useMemo(() => {
    const { boardName, layoutId, sizeId, setIds } = STORY_BOARDS[fixture].board;
    return hasBoard ? { boardType: boardName, layoutId, sizeId, setIds } : null;
  }, [fixture, hasBoard]);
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
  return (
    <HomeBoardPillView
      state={state}
      board={board}
      isExpanded={isExpanded}
      onPress={noop}
      onArtReadinessChange={onArtReadinessChange}
    />
  );
}
