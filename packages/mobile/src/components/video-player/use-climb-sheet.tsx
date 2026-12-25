import { lazy, Suspense, useCallback, useState, type ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import { announceQueued } from '../../lib/announce-queued';
import { resolveClimbRenderBoard } from '../../lib/boards/climb-render-board';
import { climbToQueueItem } from '../../lib/climb-to-queue-item';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { hapticSelection } from '../../lib/haptics';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useQueueActions } from '../../providers/queue-provider';
import type { WatchLook } from '../../lib/video-watches/watch-look';
import type { usePlayerDismissAndWait } from '../create-climb/use-player-dismiss-and-wait';
import { useLeavingSheet } from './use-leaving-sheet';
import type { ClimbSheetLater } from './ClimbSheet';
import type { VideoClimb } from './use-video-climb';

const ClimbSheet = lazy(() => import('./ClimbSheet'));

type ClimbSheetOptions = {
  /** Null where this phone doesn't know enough about the climb to do anything with it. */
  known: VideoClimb | null;
  name: string;
  /** "V6 · 40°". */
  line: string | null;
  place: string | null;
  /** The player lies on the climb's own page, so that is what is under it. */
  isOverClimb: boolean;
  /** Null when this climb can't be saved. */
  later: ClimbSheetLater | null;
  /** Hears what they did with the climb. */
  look: Pick<WatchLook, 'did'>;
  dismiss: ReturnType<typeof usePlayerDismissAndWait>;
  onClose: () => void;
};

/**
 * What can be done with the climb of a video: put it on the board, queue it, open it. Every one of them is
 * the app's own action. A video never lights a wall by itself: Put on board opens the player on the climb
 * and presses the button there, as the MiniPlayer's bulb does. `sheet` has to be rendered by whoever calls this.
 */
export function useClimbSheet({
  known,
  name,
  line,
  place,
  isOverClimb,
  later,
  look,
  dismiss,
  onClose,
}: ClimbSheetOptions): {
  open: (() => void) | null;
  sheet: ReactNode;
} {
  const { t } = useTranslation('video');
  const router = useRouter();
  const { boardConfig: activeBoard, openPlayDrawer } = useDrawerHost();
  const { addToQueue } = useQueueActions();
  const tell = useTell();
  const { data: shown, visible, open: show, close, leaveFor, onFullyDismissed } = useLeavingSheet<VideoClimb>();
  // For this visit to the sheet. A climb can be in the queue twice.
  const [isAdded, setAdded] = useState(false);
  const open = useCallback(() => {
    if (known) {
      setAdded(false);
      show(known);
    }
  }, [known, show]);

  const sheet = () => {
    if (!shown) {
      return null;
    }
    const { climb, board } = shown;
    const fitsActiveBoard = activeBoard !== null && resolveClimbRenderBoard(climb, activeBoard)?.incompatible === false;
    /** The player goes first: whatever comes next is under it. */
    const leave = (then: () => void) =>
      leaveFor(async () => {
        if ((await dismiss()).status === 'dismissed') {
          then();
        }
      });
    const putOnBoard = () => {
      look.did('putOnBoard');
      leave(() =>
        openPlayDrawer(climb, {
          previewQueueItem: climbToQueueItem(climb),
          putOnBoard: true,
        }),
      );
    };
    const openClimb = () => {
      look.did('openedClimb');
      return isOverClimb
        ? leaveFor(onClose)
        : leave(() =>
            openClimbInPlayDrawer(
              { kind: 'climb', climb, boardConfig: board },
              { openPlayDrawer, router },
              { preview: true },
            ),
          );
    };
    const add = async (say: () => void) => {
      if ((await addToQueue(climbToQueueItem(climb))) === 'added') {
        hapticSelection();
        say();
      }
    };
    const sayHere = () => {
      setAdded(true);
      announceQueued(t('player.inQueue'));
    };
    // The app's own "added" is under this page on iOS, and the sheet that would say it is gone.
    const sayAfter = () => void tell(t('player.inQueue'));
    return (
      <Suspense fallback={null}>
        <ClimbSheet
          climb={climb}
          board={board}
          name={name}
          line={line}
          place={place}
          visible={visible}
          isAdded={isAdded}
          later={later}
          onPutOnBoard={fitsActiveBoard ? putOnBoard : null}
          // For another board the queue asks first, and that question needs the page to itself.
          onAddToQueue={fitsActiveBoard ? () => void add(sayHere) : () => leaveFor(() => void add(sayAfter))}
          onOpenClimb={openClimb}
          onClose={close}
          onFullyDismissed={onFullyDismissed}
        />
      </Suspense>
    );
  };
  return { open: known ? open : null, sheet: sheet() };
}
