import { useTranslation } from 'react-i18next';
import type { ArrivalUndoOffer } from '../../lib/gym-arrival/arrival-undo';
import { homeBoardSummary } from '../home/board-pill/home-board-summary';
import { UndoSnackbar, type UndoSnackbarProps } from '../UndoSnackbar';

/** What the bar says. The place it was switched at is the gym's name, when it has one. */
export type ArrivalUndoBarOffer = Pick<ArrivalUndoOffer, 'board' | 'previous' | 'nonce'> & {
  place: Pick<ArrivalUndoOffer['place'], 'gymName'>;
};

/** "Switched to Kilter Original at Climbat La Foixarda · Undo". */
export function ArrivalUndoBarView({
  offer,
  visible,
  ...bar
}: { offer: ArrivalUndoBarOffer | null } & Pick<
  UndoSnackbarProps,
  'visible' | 'duration' | 'bottom' | 'focusUndoOnShow' | 'onUndo' | 'onDismiss'
>) {
  const { t } = useTranslation('boards');
  const board = offer ? homeBoardSummary(offer.board).name : '';
  const gym = offer?.place.gymName ?? null;
  return (
    <UndoSnackbar
      {...bar}
      visible={offer !== null && visible}
      nonce={offer?.nonce ?? 0}
      message={
        gym === null ? t('mobile.gymArrival.switched', { board }) : t('mobile.gymArrival.switchedAt', { board, gym })
      }
      messageLines={3}
      undoLabel={t('mobile.friendBoards.undo')}
      undoAccessibilityLabel={
        offer ? t('mobile.gymArrival.undoTo', { board: homeBoardSummary(offer.previous).name }) : undefined
      }
    />
  );
}
