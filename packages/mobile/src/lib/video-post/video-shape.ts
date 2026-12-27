import { isFullScreenPortrait } from '@boardsesh/video-edit';
import { cropTools } from '../video-edit/exporter';

export type ShapeProblem = 'sideways' | 'not-portrait';

/**
 * Why a video can't go on a climb, or null when it can. A build that can crop makes any shape right, so only an
 * older one turns a video down. Every way to post asks here. For posting only: Compare takes any shape.
 * Takes a video that `usableVideo` let through, so one without a size never hears that it was filmed wrong.
 */
export function shapeProblem(video: { width: number; height: number }): ShapeProblem | null {
  if (isFullScreenPortrait(video) || cropTools().canCrop) {
    return null;
  }
  return video.width > video.height ? 'sideways' : 'not-portrait';
}
