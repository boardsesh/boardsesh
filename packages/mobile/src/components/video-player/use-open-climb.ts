import { useContext, useRef } from 'react';
import { useNavigationContainerRef, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { usePhoneSplit } from '../../hooks/use-phone-split';
import { useTell } from '../../hooks/use-tell';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { keepVideoUnder, keepWayBack, type VideoUnder } from '../../lib/climb-videos/way-back';
import { drawerOpensClimb } from '../../lib/drawer-opens-climb';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { resolveAppStackState } from '../../lib/phone-split-player';
import { PLAYER_DISMISS_CEILING_MS } from '../../lib/player-dismiss-timing';
import type { WatchLook } from '../../lib/video-watches/watch-look';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import type { usePlayerDismissAndWait } from '../create-climb/use-player-dismiss-and-wait';
import { readRoutePlayerSnapshot } from '../play-drawer/route-player-handoff';
import { usePushAfterPlayerDismiss } from '../play-drawer/use-push-after-player-dismiss';
import { openAgain } from './open-video';
import { PlayerVisitContext, watchAgain, type PlayerVisit } from './player-visit';
import type { VideoClimb } from './use-video-climb';

type OpenClimbOptions = {
  /** Null where this phone doesn't know enough about the climb to open it. */
  known: VideoClimb | null;
  /**
   * The climb's own drawer opened the video, and handed the climb over. A list of their own videos says so itself
   * (`OwnToWatch.isFromClimb`), for a posted video and an attempt alike.
   */
  isFromClimb: boolean;
  /** Hears that they went to the climb. */
  look: Pick<WatchLook, 'did'>;
  dismiss: ReturnType<typeof usePlayerDismissAndWait>;
};

/**
 * What the video lies on: the page, how many other videos are in between, as after a notice over the feed, and
 * whether a `/play` is anywhere under it. Null before there is a stack to read.
 */
function whatIsUnder(rootState: unknown): { page: string | undefined; videos: number; hasPlayer: boolean } | null {
  const stack = resolveAppStackState(rootState);
  if (!stack) {
    return null;
  }
  const below = stack.routes.slice(0, stack.index).map(({ name }) => name);
  const at = below.findLastIndex((name) => name !== 'video');
  return { page: below[at], videos: below.length - 1 - at, hasPlayer: below.includes('play') };
}

/** Their own videos of one climb, opened from that climb's own drawer. */
const isOwnFromClimb = ({ toWatch }: PlayerVisit): boolean =>
  toWatch !== null && 'own' in toWatch && toWatch.isFromClimb === true;

/** The video in front, and the climb whose videos they swipe through, for a video that opens from the drawer. */
function videoInFront({ toWatch, pager }: PlayerVisit): VideoUnder {
  const shown = toWatch && !('own' in toWatch) ? toWatch : null;
  const video = pager.current?.().video ?? shown?.video;
  const from = shown?.list?.from;
  return { videoId: video?.id ?? null, climbUuid: from?.kind === 'climb' ? from.uuid : null };
}

/**
 * Opens the climb of a video in the play drawer, to look at: no wall lights and nothing is queued. Null where there
 * is nothing to open.
 *
 * - No `/play` under the video: the drawer opens over it. The video stays where it is, paused while it is covered,
 *   and closing the drawer shows it again (`use-way-back-to-video.ts` says when it goes along instead).
 * - That climb's drawer under the video: closing the video is all there is to do.
 * - A drawer on another climb under it: the video goes first, because a second `/play` would share that one's
 *   target, and the climb opens in it. Closing it opens the video again.
 * - A drawer beside a list (a tablet, an open iPhone Duo) is not a page: the video goes, and nothing comes back,
 *   because that drawer never closes.
 */
export function useOpenClimb({ known, isFromClimb, look, dismiss }: OpenClimbOptions): (() => void) | null {
  const { t } = useTranslation('video');
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  const { openPlayDrawer, usesDetailPane } = useDrawerHost();
  const isPhoneSplit = usePhoneSplit();
  const isBoardVisible = useIsBoardConfigVisible();
  const tell = useTell();
  const leaveVideo = usePushAfterPlayerDismiss(dismiss, 'video-open-climb');
  const visit = useContext(PlayerVisitContext);
  const isAsking = useRef(false);

  const open = async ({ climb, board }: VideoClimb) => {
    const under = whatIsUnder(navigation.isReady() ? navigation.getRootState() : null);
    const { page, videos } = under ?? { page: undefined, videos: 0 };
    const hasPane = usesDetailPane || isPhoneSplit;
    const staysUnder = under !== null && !under.hasPlayer && !hasPane;
    // An id is one climb on one board. Its drawer keeps the angle they had there, also for a video at another one.
    const isUnder =
      page === 'play'
        ? readRoutePlayerSnapshot()?.climbUuid === climb.uuid
        : // A drawer beside a list is not a page and doesn't say what it shows, but it was that climb when it opened this.
          (isFromClimb || isOwnFromClimb(visit)) && hasPane;
    if (!isUnder && !(await drawerOpensClimb(climb, board, isBoardVisible))) {
      void tell(t('player.climbNotOpened'));
      return;
    }
    look.did('openedClimb');
    // Now, because the pager is gone once the video has closed.
    const generation = captureAuthCredentialGeneration();
    const show = (videoToReturnTo: string | undefined) =>
      openClimbInPlayDrawer(
        { kind: 'climb', climb, boardConfig: board },
        {
          router,
          openPlayDrawer: (shown, how) =>
            openPlayDrawer(shown, videoToReturnTo === undefined ? how : { ...how, videoToReturnTo }),
        },
        { preview: true },
      );
    if (staysUnder) {
      show(keepVideoUnder(generation, videoInFront(visit)));
      return;
    }
    const again = !isUnder && !hasPane ? watchAgain(visit, { isClimbGone: page === 'play' }) : null;
    leaveVideo(() => {
      const opens = () => {
        if (!isUnder) {
          show(again ? keepWayBack(generation, () => openAgain(again)) : undefined);
        }
      };
      if (videos === 0) {
        opens();
        return;
      }
      router.dismiss(videos);
      setTimeout(opens, PLAYER_DISMISS_CEILING_MS);
    });
  };
  if (!known) {
    return null;
  }
  return () => {
    // A second tap while the first one is still looking the climb up.
    if (!isAsking.current) {
      isAsking.current = true;
      void open(known).finally(() => {
        isAsking.current = false;
      });
    }
  };
}
