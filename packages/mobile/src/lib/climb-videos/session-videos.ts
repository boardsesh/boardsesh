import type { SessionFeedItem } from '@boardsesh/shared-schema';
import type { ClimbVideo } from '../video-post/climb-video-requests';
import { isHidden } from './gone-videos';
import { shownRow, type ShownVideo } from './shown-video';

/** As many as a session's card has room for. */
const AT_MOST = 3;
const NO_ROWS: readonly ClimbVideo[] = [];

/** The videos that the crew feed has on a session. The query asks for every field, which `ClimbVideo` stands for. */
export const rowsOfSession = ({ videos }: Pick<SessionFeedItem, 'videos'>): readonly ClimbVideo[] =>
  (videos as readonly ClimbVideo[] | undefined) ?? NO_ROWS;

export type SessionVideos = {
  videos: readonly ShownVideo[];
  /** The cover of the first in full size. Null when there is none, and then its small one is all there is. */
  largePosterUrl: string | null;
  /** Videos of the session that the card has no room for. */
  moreCount: number;
};

/** Without the ones deleted, reported or blocked on this phone, which a loaded feed still has. */
export function videosOfSession(
  session: Pick<SessionFeedItem, 'videos' | 'videoCount'>,
  gone: ReadonlySet<string>,
): SessionVideos {
  const rows = rowsOfSession(session);
  const watchable = rows.filter((row) => !isHidden(gone, shownRow(row)));
  const videos = watchable.slice(0, AT_MOST).map(shownRow);
  const unseen = Math.max(0, (session.videoCount ?? rows.length) - rows.length);
  return {
    videos,
    largePosterUrl: watchable[0]?.largePosterUrl ?? null,
    moreCount: unseen + watchable.length - videos.length,
  };
}
