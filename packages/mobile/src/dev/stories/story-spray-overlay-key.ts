import { currentOverlayVersionPrefix } from '../../hooks/renderer-version';
import type { StorySprayGeometry } from '../fixtures/boards';

// Native warmup removes unversioned PNGs. Keep these bundled fixtures in a
// distinct namespace so a private wall's overlay can never match a story.
export function storySprayOverlayKey(photoId: StorySprayGeometry['photoId'], config: string): string {
  let hash = 2166136261;
  for (let index = 0; index < config.length; index++) {
    hash = Math.imul(hash ^ config.charCodeAt(index), 16777619);
  }
  return `${currentOverlayVersionPrefix()}story-${photoId}-${(hash >>> 0).toString(16)}`;
}
