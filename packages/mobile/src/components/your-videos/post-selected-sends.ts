import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { openPostSends } from '../video-post/open-post-video';

/** What Post does with the selected sends. Nothing is uploaded before they say so on the Post screen. */
export const postSelectedSends = (archive: Archive, sends: readonly Attempt[], alternateIds: readonly string[]) =>
  openPostSends(archive, sends, 'library', alternateIds);
