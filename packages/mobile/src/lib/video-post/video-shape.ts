import { isFullScreenPortrait } from '@boardsesh/video-edit';

export type ShapeProblem = 'sideways' | 'not-portrait';

/**
 * Why a video can't go on a climb, or null when its shape is right. For posting only: Compare takes any shape.
 * Takes a video that `usableVideo` let through, so one without a size never hears that it was filmed wrong.
 */
export function shapeProblem(video: { width: number; height: number }): ShapeProblem | null {
  if (isFullScreenPortrait(video)) {
    return null;
  }
  return video.width > video.height ? 'sideways' : 'not-portrait';
}
