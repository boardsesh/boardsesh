import type { VideoImportEvent } from '@boardsesh/analytics';
import { track } from './analytics';

/** One step of a video import, counted. The builders in `@boardsesh/analytics` hold what may be said. */
export function trackVideoImport(event: VideoImportEvent): void {
  track(event.name, event.properties);
}
