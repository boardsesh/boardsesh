import { useIsFocused } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { canCompareVideos } from '../../lib/video-compare/can-compare';
import { useAuth } from '../../providers/auth-provider';
import { VideoPostHost } from '../video-post/VideoPostHost';
import { ClimbEnd, ClimberEnd, SessionEnd } from './EndPage';
import { FeedVideos } from './FeedVideos';
import {
  dropVideoToWatch,
  openedFor,
  videoToWatch,
  type OwnToWatch,
  type VideoList,
  type VideosFrom,
  type VideoToWatch,
} from './open-video';
import { PlayerVisitContext, type PlayerVisit } from './player-visit';
import { useColdVideo } from './use-cold-video';
import { useClimberVideoList, useClimbVideoList, useSessionVideoList, type LiveList } from './use-video-list';
import { VideoPager } from './VideoPager';
import { VideoUnavailable } from './VideoUnavailable';
import { LinkReportHost } from '../link-reports/LinkReportHost';

// Only their own logs and Your videos have these.
const OwnVideosPager = lazy(() => import('./OwnVideosPager'));

export type VideoScreenProps = { id: string | undefined; onClose: () => void };

/**
 * The videos posted here, from the one they tapped. What they are lives only as long as the app does. An address
 * with nothing in memory behind it is a link to one video: the server is asked for that one
 * ({@link ColdOpenedVideo}). Without the video player in this build, or without an id, it closes again.
 */
export function VideoScreen({ id, onClose: close }: VideoScreenProps) {
  const onClose = useCloseOnce(close);
  const [toWatch] = useState(() => videoToWatch(id));
  // The account that opened it, which may have signed out before this screen was there.
  const [generation] = useState(() => openedFor(id) ?? captureAuthCredentialGeneration());
  const coldId = toWatch === null && canCompareVideos ? id : undefined;
  const isGone = toWatch === null && coldId === undefined;
  useEffect(() => {
    if (isGone) {
      onClose();
    }
  }, [isGone, onClose]);
  // Only when the screen goes: `onClose` changes when it is in front again after a close that did not take it away.
  useEffect(
    () => () => {
      if (id !== undefined) {
        dropVideoToWatch(id);
      }
    },
    [id],
  );
  if (toWatch) {
    return <Opened toWatch={toWatch} generation={generation} onClose={onClose} />;
  }
  return coldId === undefined ? null : <ColdOpenedVideo id={coldId} onClose={onClose} />;
}

type OpenedProps = { toWatch: VideoToWatch | OwnToWatch; generation: number; onClose: () => void };

function Opened({ toWatch, generation, onClose }: OpenedProps) {
  const pager = useRef<PlayerVisit['pager']['current']>(null);
  const visit = useMemo<PlayerVisit>(() => ({ toWatch, pager }), [toWatch]);
  return (
    <PlayerVisitContext value={visit}>
      {/* The one around the play drawer is under this screen. */}
      <LinkReportHost isPane>
        <OpenVideos toWatch={toWatch} generation={generation} onClose={onClose} />
      </LinkReportHost>
    </PlayerVisitContext>
  );
}

/**
 * One video from a link, on its own: no list around it, the way a profile opens one. Nothing shows while the server
 * is asked, also again after another account signed in. Whatever keeps it from this climber says the same thing.
 */
function ColdOpenedVideo({ id, onClose }: { id: string; onClose: () => void }) {
  const { isLoading } = useAuth();
  const cold = useColdVideo(id, !isLoading);
  const row = cold.kind === 'found' ? cold.row : null;
  const toWatch = useMemo<VideoToWatch | null>(() => (row ? { video: shownRow(row) } : null), [row]);
  if (cold.kind === 'unavailable') {
    return <VideoUnavailable />;
  }
  // Nobody opened it, so it is for the account the server answered: the player closes when that one signs out.
  return toWatch && cold.kind === 'found' ? (
    <Opened key={cold.generation} toWatch={toWatch} generation={cold.generation} onClose={onClose} />
  ) : null;
}

/**
 * More than one thing can end the player at the same time: a sign-out takes the library and the account, and a delete
 * can finish after ✕. Only the first closes it, or the screen under the player would go as well.
 *
 * Closing goes back from whatever is in front. Under another screen that is the other screen, and the player stays. So
 * once it is in front again it can be closed again, and with another function, so that what closes it when it has
 * nothing left to show does so once more.
 */
function useCloseOnce(close: () => void): () => void {
  const isFocused = useIsFocused();
  const isClosing = useRef(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (isFocused && isClosing.current) {
      isClosing.current = false;
      setRound((before) => before + 1);
    }
  }, [isFocused]);
  // `round` only gives it a new function.
  return useCallback(() => {
    if (!isClosing.current) {
      isClosing.current = true;
      close();
    }
  }, [close, round]);
}

function OpenVideos({
  toWatch,
  generation,
  onClose,
}: {
  toWatch: VideoToWatch | OwnToWatch;
  generation: number;
  onClose: () => void;
}) {
  // Nothing here outlives the sign-out of the account that opened it.
  const isTheirs = useAuthGeneration() === generation;
  useEffect(() => {
    if (!isTheirs) {
      onClose();
    }
  }, [isTheirs, onClose]);

  if ('own' in toWatch) {
    return (
      <Suspense fallback={null}>
        <OwnVideosPager toWatch={toWatch} generation={generation} onClose={onClose} />
      </Suspense>
    );
  }
  const opened = toWatch;
  const page = { opened, generation, onClose };
  const { list } = opened;
  if (!list) {
    return <OneVideo {...page} />;
  }
  const { from } = list;
  if (from.kind === 'feed') {
    return <FeedVideos {...page} list={list} feed={from.feed} />;
  }
  if (from.kind === 'session') {
    return <VideosOfSession {...page} list={list} from={from} />;
  }
  return from.kind === 'climb' ? (
    // For Add video on the last page. The one around the play drawer is under this screen.
    <VideoPostHost isPane>
      <VideosOfClimb {...page} list={list} from={from} />
    </VideoPostHost>
  ) : (
    <VideosOfClimber {...page} list={list} from={from} />
  );
}

type PagesProps = { opened: VideoToWatch; generation: number; onClose: () => void };
type ListProps<Kind extends VideosFrom['kind']> = PagesProps & {
  list: VideoList;
  from: Extract<VideosFrom, { kind: Kind }>;
};

function VideosOfClimb({ list, from, ...page }: ListProps<'climb'>) {
  const { opened } = page;
  const { links, ...live } = useClimbVideoList(opened.video, list, from);
  const { rest, tryAgain } = live;
  return (
    <VideoPager
      {...page}
      list={live}
      renderEnd={(end) => (
        <ClimbEnd {...end} opened={opened} from={from} rest={rest} links={links} onTryAgain={tryAgain} />
      )}
    />
  );
}

function VideosOfClimber({ list, from, ...page }: ListProps<'climber'>) {
  const { opened } = page;
  const live = useClimberVideoList(opened.video, list, from);
  return (
    <VideoPager
      {...page}
      list={live}
      renderEnd={(end) => <ClimberEnd {...end} opened={opened} rest={live.rest} onTryAgain={live.tryAgain} />}
    />
  );
}

function VideosOfSession({ list, from, ...page }: ListProps<'session'>) {
  const live = useSessionVideoList(page.opened.video, list, from);
  return (
    <VideoPager
      {...page}
      list={live}
      renderEnd={(end) => <SessionEnd {...end} rest={live.rest} onTryAgain={live.tryAgain} />}
    />
  );
}

/** A video on its own. */
function OneVideo(page: PagesProps) {
  const { video } = page.opened;
  const list = useMemo<LiveList>(() => ({ videos: [video], rest: 'all', loadMore: null, tryAgain: () => {} }), [video]);
  return <VideoPager {...page} list={list} renderEnd={null} />;
}
