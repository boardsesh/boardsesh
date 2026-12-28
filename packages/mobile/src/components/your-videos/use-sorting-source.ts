import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { VideoLibraryError, type OpenVideo } from '../../../modules/video-intake/src/library-contract';
import { cloudDownloads } from '../../lib/attempts/cloud-downloads';
import { samePlayback } from '../../lib/attempts/match-links';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { useAttemptPicture } from '../attempts/use-attempt-picture';
import { useGetFromCloud } from '../attempts/use-may-fetch';
import { reviewStill } from '../attempts/review-still';
import type { KeptPart } from '../video-compare/use-one-player';
import type { PageParts } from '../video-player/FeedPage';
import { useAttemptNotice } from '../video-player/use-attempt-notice';
import type { FileTold } from '../video-player/use-attempt-source';
import { useQueuedVideo } from '../video-player/use-queued-video';
import type { Watchable } from '../video-player/use-watch-source';
import type { StageNotice } from '../video-player/WatchStage';

type SortingFile = FileTold & { movie?: OpenVideo };
const CLOSED: SortingFile = { kind: 'closed' };
let openings = 0;

/**
 * A video that waits to be sorted, open for as long as it is wanted. It is no attempt yet, so nothing that looks one
 * up in the library knows it. By itself it never goes over the network: that takes a tap, and on mobile data a yes.
 * Then it comes through the iCloud queue, which goes on when they swipe away.
 */
function useSortingFile(archive: Archive, clip: ReviewClip, isWanted: boolean) {
  const getFromCloud = useGetFromCloud(archive);
  const { id, link, version, sourceRevision, missing } = clip;
  /** Another recording, or the same one after an edit. */
  const revision = [link, version, sourceRevision, missing].join(':');
  const [told, tell] = useState<SortingFile>(CLOSED);
  const [visit, setVisit] = useState(0);
  /** How many of them were let go of. */
  const closed = useRef(0);
  useEffect(() => {
    if (!isWanted || !archive.current()) {
      return;
    }
    let isHere = true;
    const show = (next: SortingFile) => isHere && tell(next);
    const close = () => {
      isHere = false;
      closed.current += 1;
      tell(CLOSED);
    };
    const open = (uri: string, movie?: OpenVideo) => {
      openings += 1;
      show({ kind: 'open', uri, serial: openings, movie });
    };
    // A file in Boardsesh is here at once. Asking the archive would wait for a whole import.
    const file = archive.uri(id);
    if (file !== null) {
      open(file);
      return close;
    }
    if (link === undefined) {
      show({ kind: 'stuck', code: 'gone' });
      return close;
    }
    const reopen = () => setVisit((last) => last + 1);
    let opening = archive.openVideo(id, { network: false });
    show({ kind: 'opening', fraction: null, stop: null });
    const read = async () => {
      try {
        return await opening.opened;
      } catch (failure) {
        const isInCloud = failure instanceof VideoLibraryError && failure.code === 'cloud';
        // It came in for this page a moment ago, and the phone didn't keep it. Held here, it stays.
        if (!isInCloud || !(await cloudDownloads(archive).mayFetchAgain(id)) || !isHere) {
          throw failure;
        }
        opening.release();
        opening = archive.openVideo(id, { network: true });
        opening.onProgress((fraction) => show({ kind: 'opening', fraction, stop: reopen }));
        return await opening.opened;
      }
    };
    read().then(
      (movie) => open(movie.uri, movie),
      (failure: unknown) =>
        show({ kind: 'stuck', code: failure instanceof VideoLibraryError ? failure.code : 'unreadable' }),
    );
    return () => {
      close();
      opening.release();
    };
  }, [archive, id, link, revision, isWanted, visit]);

  const isInCloud = told.kind === 'stuck' && told.code === 'cloud';
  const again = useCallback(
    (isTapped: boolean) => {
      // The phone has nothing new to say about one that is in iCloud. The queue gets it.
      if (!isTapped || !isInCloud) {
        setVisit((last) => last + 1);
        return;
      }
      const before = closed.current;
      void getFromCloud([id], { isWanted: () => closed.current === before, first: true });
    },
    [isInCloud, getFromCloud, id],
  );
  const shown = useQueuedVideo(archive, id, { told, isInFront: isWanted, again });
  const onBroke = useCallback(() => tell({ kind: 'stuck', code: 'unreadable' }), []);
  return { told: isWanted ? shown : CLOSED, again, onBroke };
}

type Options = {
  /** Its page is in front, with nothing over it. */
  isWanted: boolean;
  /** The part that plays, in seconds. Null for all of it. */
  kept: KeptPart | null;
  /** The verified movie can play at normal speed even if Photos lists a longer edit. */
  playbackMs?: number;
  /** When the split editor offers a new scan, reopening only the preview can't recover its missing timeline. */
  splitRetry?: 'scan' | 'preview';
};
type SortingSource = Pick<PageParts, 'size' | 'still'> & {
  /** Null while there is nothing to play. */
  watchable: Watchable | null;
  /** What to say then. */
  notice: StageNotice | null;
};

/** The video of a page while sorting, what the page says without it, and its picture. */
export function useSortingSource(
  archive: Archive,
  clip: ReviewClip,
  { isWanted, kept, playbackMs, splitRetry }: Options,
): SortingSource {
  const { t } = useTranslation('video');
  const source = useSortingFile(archive, clip, isWanted);
  const { told, onBroke } = source;
  const isMissing = clip.link === undefined && (!!clip.missing || (told.kind === 'stuck' && told.code === 'gone'));
  const notice = useAttemptNotice(archive, clip, source, null);

  const wrongTimeline =
    told.kind === 'open' &&
    clip.link &&
    (splitRetry || playbackMs !== undefined) &&
    (!told.movie || !samePlayback(clip.durationMs, playbackMs, told.movie));
  const uri = told.kind === 'open' && !wrongTimeline ? told.uri : null;
  const serial = told.kind === 'open' ? told.serial : 0;
  const start = kept?.start;
  const end = kept?.end;
  const seconds = (playbackMs ?? clip.durationMs) / 1000;
  const watchable = useMemo<Watchable | null>(
    () =>
      uri === null
        ? null
        : {
            key: [serial, start, end].join('-'),
            source: uri,
            seconds,
            kept: start === undefined || end === undefined ? null : { start, end },
            onBroke,
          },
    [uri, serial, start, end, seconds, onBroke],
  );

  const picture = useAttemptPicture(archive, reviewStill(clip), false).source;
  const still = useMemo(() => picture && { source: picture, cachePolicy: 'none' as const }, [picture]);
  const { width, height } = clip;
  const size = useMemo(() => ({ width, height }), [width, height]);
  if (wrongTimeline) {
    return {
      size,
      still,
      watchable: null,
      notice: {
        words: t('bulk.timingDiffers'),
        tryAgain: splitRetry === 'scan' ? undefined : () => source.again(false),
      },
    };
  }
  const instead = isWanted ? notice : null;
  return { size, still, watchable, notice: isMissing ? { words: t('attempts.missing') } : instead };
}
