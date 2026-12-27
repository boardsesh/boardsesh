import { useMemo, useSyncExternalStore } from 'react';
import { logClips } from '../../lib/attempts/log-clips';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import { goneVideos, isHidden } from '../../lib/climb-videos/gone-videos';
import { postOf } from '../../lib/climb-videos/log-videos';
import { shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { useHostedOnClimb } from '../climb-videos/use-hosted-on-climb';
import { usePostFates, usePostNames } from '../climb-videos/use-post-fates';
import type { LibraryFilter } from './library-filter';
import type { PostedElsewhere } from './PostedElsewhereRow';

const NONE: readonly PostedElsewhere[] = [];
const NOTHING = { shown: NONE, isAny: false };
const isDeleted = ({ stage }: ShownVideo) => stage.kind === 'failed' && stage.reason === 'removed';

/**
 * Their posted videos of one climb that this phone has no copy of: filmed on another phone, or the copy was
 * deleted. Without them this page would say there are fewer videos than the picture on the log does. They open in
 * the player for posted videos, and can't be selected or changed here. Not for all climbs at once: the server only
 * lists them by climb. `isAny`: there are some on this climb, whatever the filter leaves of them.
 */
export function usePostedElsewhere(project: AttemptProject | null, filter: LibraryFilter, clips: readonly Attempt[]) {
  const { show, angle, isThisLog } = filter;
  const { boardName = '', climbUuid = '', tickUuid = null } = project ?? {};
  const isOn = project !== null;
  const { rows, canWatch, isKnown } = useHostedOnClimb(boardName, climbUuid, isOn);
  const gone = useSyncExternalStore(goneVideos.subscribe, goneVideos.get, goneVideos.get);
  const names = usePostNames();
  const missing = useMemo(() => {
    const listed = new Set(rows.map(({ id }) => id));
    return clips.flatMap((clip) => postOf(clip, names) ?? []).filter((id) => !listed.has(id));
  }, [rows, clips, names]);
  // The rows of the list read the answers: "Posted" goes off one whose post was deleted.
  usePostFates(missing, isOn && canWatch && isKnown);
  // One value for the whole library, so this looks again after each change to it.
  const library = useSyncExternalStore(logClips.subscribe, logClips.postIds, logClips.postIds);
  const saved = useMemo(() => library && new Set([...library].map((id) => names.get(id) ?? id)), [library, names]);
  return useMemo(() => {
    if (!isOn || saved === null) {
      return NOTHING;
    }
    const all = rows
      .filter((row) => row.isMine && !saved.has(row.id))
      .map((row) => ({ row, video: shownRow(row) }))
      .filter(({ video }) => !isHidden(gone, video) && !isDeleted(video));
    // Nobody wrote down whether they were the send.
    const isLeftOut = show === 'sends' || show === 'attempts';
    const shown = isLeftOut
      ? NONE
      : all.filter(({ row }) => (!isThisLog || row.logUuid === tickUuid) && (angle === null || row.angle === angle));
    return { shown, isAny: all.length > 0 };
  }, [isOn, rows, gone, saved, isThisLog, tickUuid, angle, show]);
}
