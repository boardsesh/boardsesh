import { memo, useMemo } from 'react';
import type { PlaylistCoverRender } from '../../../lib/playlists/playlist-cover-board';
import { useBoardRenderData } from '../../../lib/use-board-render-data';
import type { HoldPlacement } from '../../board-renderer/types';
import { useParseFrames } from '../../board-renderer/use-parse-frames';
import { FrostedBokeh } from '../../FrostedBokeh';
import { projectGlowLayer } from './project-glow';

const NO_HOLDS: HoldPlacement[] = [];

/** One climb's lit holds as still light, in plain gradients: no GPU view, and it never moves. */
export const ProjectGlow = memo(function ProjectGlow({
  render,
  width,
  height,
}: {
  render: PlaylistCoverRender;
  width: number;
  height: number;
}) {
  const data = useBoardRenderData(render);
  const holds = useParseFrames(render.frames, render.boardName, data?.holdsData ?? NO_HOLDS);
  const layer = useMemo(
    () =>
      data
        ? projectGlowLayer({
            key: render.climbUuid,
            holds,
            board: { width: data.boardWidth, height: data.boardHeight },
            card: { width, height },
          })
        : null,
    [data, holds, render.climbUuid, width, height],
  );
  // By climb, so a recycled card starts on its own light instead of fading over from the last one's.
  return layer ? <FrostedBokeh key={layer.key} layer={layer} testID="project-glow" /> : null;
});
