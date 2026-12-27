import { useIsFocused } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { VideoPostHost } from '../video-post/VideoPostHost';
import { ClimbEnd, ClimberEnd } from './EndPage';
import { FeedVideos } from './FeedVideos';
import {
  dropVideoToWatch,
  openedFor,
  videoToWatch,
  type VideoList,
  type VideosFrom,
  type VideoToWatch,
} from './open-video';
import { PlayerVisitContext, type PlayerVisit } from './player-visit';
import { useClimberVideoList, useClimbVideoList, type LiveList } from './use-video-list';
import { VideoPager } from './VideoPager';
import { LinkReportHost } from '../link-reports/LinkReportHost';

// Only their own logs and Your videos have these.
const OwnVideosPager = lazy(() => import('./OwnVideosPager'));

export type VideoScreenProps = { id: string | undefined; onClose: () => void };

/** The videos posted here, from the one they tapped. What they are lives only as long as the app does, so an old link closes again. */
export function VideoScreen({ id, onClose: close }: VideoScreenProps) {
  const onClose = useCloseOnce(close);
  const [toWatch] = useState(() => videoToWatch(id));
  // The account that opened it, which may have signed out before this screen was there.
  const [generation] = useState(() => openedFor(id) ?? captureAuthCredentialGeneration());
  const isGone = toWatch === null;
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
  const pager = useRef<PlayerVisit['pager']['current']>(null);
  const visit = useMemo<PlayerVisit>(() => ({ toWatch, pager }), [toWatch]);
  return toWatch ? (
    <PlayerVisitContext value={visit}>
      {/* The one around the play drawer is under this screen. */}
      <LinkReportHost isPane>
        <OpenVideos toWatch={toWatch} generation={generation} onClose={onClose} />
      </LinkReportHost>
    </PlayerVisitContext>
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
  toWatch: NonNullable<ReturnType<typeof videoToWatch>>;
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

/** A video on its own. */
function OneVideo(page: PagesProps) {
  const { video } = page.opened;
  const list = useMemo<LiveList>(() => ({ videos: [video], rest: 'all', loadMore: null, tryAgain: () => {} }), [video]);
  return <VideoPager {...page} list={list} renderEnd={null} />;
}
