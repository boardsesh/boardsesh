import { useContext, useRef } from 'react';
import { useNavigationContainerRef, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { usePhoneSplit } from '../../hooks/use-phone-split';
import { useTell } from '../../hooks/use-tell';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { keepWayBack } from '../../lib/climb-videos/way-back';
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
import { PlayerVisitContext, watchAgain } from './player-visit';
import type { VideoClimb } from './use-video-climb';

type OpenClimbOptions = {
  /** Null where this phone doesn't know enough about the climb to open it. */
  known: VideoClimb | null;
  /** The climb's own drawer opened the video, and handed the climb over. */
  isFromClimb: boolean;
  /** Hears that they went to the climb. */
  look: Pick<WatchLook, 'did'>;
  dismiss: ReturnType<typeof usePlayerDismissAndWait>;
};

/** What the video lies on: the page, and how many other videos are in between, as after a notice over the feed. */
function whatIsUnder(rootState: unknown): { page: string | undefined; videos: number } {
  const stack = resolveAppStackState(rootState);
  const below = stack?.routes.slice(0, stack.index).map(({ name }) => name) ?? [];
  const at = below.findLastIndex((name) => name !== 'video');
  return { page: below[at], videos: below.length - 1 - at };
}

/**
 * Opens the climb of a video in the play drawer, to look at: no wall lights and nothing is queued. The video goes
 * first, so the drawer never lies over one. Where that climb's drawer is under the video, closing is all there is
 * to do. Null where there is nothing to open.
 *
 * When they only look and close the drawer again, they are back in the video (`use-way-back-to-video.ts`). Not from a
 * drawer beside a list: that one never closes.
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
    const { page, videos } = whatIsUnder(navigation.isReady() ? navigation.getRootState() : null);
    // An id is one climb on one board. Its drawer keeps the angle they had there, also for a video at another one.
    const isUnder =
      page === 'play'
        ? readRoutePlayerSnapshot()?.climbUuid === climb.uuid
        : // A drawer beside a list is not a page and doesn't say what it shows, but it was that climb when it opened this.
          isFromClimb && (usesDetailPane || isPhoneSplit);
    if (!isUnder && !(await drawerOpensClimb(climb, board, isBoardVisible))) {
      void tell(t('player.climbNotOpened'));
      return;
    }
    look.did('openedClimb');
    // Now, because the pager is gone once the video has closed.
    const generation = captureAuthCredentialGeneration();
    const returns = !isUnder && !usesDetailPane && !isPhoneSplit;
    const again = returns ? watchAgain(visit, { isClimbGone: page === 'play' }) : null;
    leaveVideo(() => {
      const show = () => {
        if (isUnder) {
          return;
        }
        const videoToReturnTo = again ? keepWayBack(generation, () => openAgain(again)) : undefined;
        openClimbInPlayDrawer(
          { kind: 'climb', climb, boardConfig: board },
          {
            router,
            openPlayDrawer: (shown, how) =>
              openPlayDrawer(shown, videoToReturnTo === undefined ? how : { ...how, videoToReturnTo }),
          },
          { preview: true },
        );
      };
      if (videos === 0) {
        show();
        return;
      }
      router.dismiss(videos);
      setTimeout(show, PLAYER_DISMISS_CEILING_MS);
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
