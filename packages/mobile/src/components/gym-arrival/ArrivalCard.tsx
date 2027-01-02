import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  gymArrivalCardShown,
  gymArrivalDismissed,
  gymArrivalSwitched,
  type GymArrivalCardSurface,
} from '@boardsesh/analytics';
import type { UserBoard } from '@boardsesh/shared-schema';
import { track } from '../../lib/analytics';
import { announceQueued } from '../../lib/announce-queued';
import { takeArrivalBoard } from '../../lib/gym-arrival/arrival-actions';
import {
  arrivalBoardIds,
  arrivalBoards,
  arrivalOpening,
  dismissArrival,
  type Arrival,
} from '../../lib/gym-arrival/arrival-store';
import { useToast } from '../../providers/toast-provider';
import { describeGymBoards } from '../home/board-switcher/home-switcher-boards';
import { useRememberedAngles } from '../home/board-switcher/use-remembered-angles';
import { GymArrivalCardView } from './GymArrivalCardView';

/** The card moves what is under it. A tap meant for that lands within this long, and does nothing. */
export const CARD_ARMS_AFTER_MS = 500;

/** The opening in which each place last counted its card. */
const countedIn: Partial<Record<GymArrivalCardSurface, number>> = {};

type ArrivalCardProps = {
  arrival: Arrival;
  surface: GymArrivalCardSurface;
  /** ✕, or a board that was taken. */
  onAnswered?: () => void;
};

/** The card for one finding. Other boards make it another card, with its own half second. */
export const ArrivalCard = memo(function ArrivalCard(props: ArrivalCardProps) {
  return <LiveArrivalCard key={arrivalBoardIds(props.arrival)} {...props} />;
});

function LiveArrivalCard({ arrival, surface, onAnswered }: ArrivalCardProps) {
  const { t } = useTranslation('boards');
  const { showToast } = useToast();
  const isFocused = useIsFocused();
  const { evidence, outcome, place } = arrival;
  const rememberedAngles = useRememberedAngles();
  const boards = useMemo(
    () => describeGymBoards(arrivalBoards(arrival), rememberedAngles),
    [arrival, rememberedAngles],
  );

  const isArmed = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      isArmed.current = true;
    }, CARD_ARMS_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  // Once it has stood there for a moment with its screen in front.
  const heading = place.gymName ?? boards[0]?.name ?? '';
  const spoken = t('mobile.gymArrival.youAreAtPlace', { place: heading });
  useEffect(() => {
    if (!isFocused || countedIn[surface] === arrivalOpening()) {
      return;
    }
    const timer = setTimeout(() => {
      countedIn[surface] = arrivalOpening();
      announceQueued(spoken);
      const event = gymArrivalCardShown({ evidence, outcome, surface });
      track(event.name, event.properties);
    }, CARD_ARMS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [isFocused, surface, evidence, outcome, spoken]);

  const isTaking = useRef(false);
  const onSwitch = useCallback(
    async (board: UserBoard) => {
      if (!isArmed.current || isTaking.current) {
        return;
      }
      isTaking.current = true;
      const hasSwitched = await takeArrivalBoard(arrival, board);
      isTaking.current = false;
      if (!hasSwitched) {
        showToast(t('mobile.boardSwitchError'), 'error');
        return;
      }
      const event = gymArrivalSwitched({ evidence, surface });
      track(event.name, event.properties);
      onAnswered?.();
    },
    [arrival, evidence, surface, onAnswered, showToast, t],
  );
  const onDismiss = useCallback(() => {
    if (!isArmed.current) {
      return;
    }
    dismissArrival();
    const event = gymArrivalDismissed({ evidence, surface });
    track(event.name, event.properties);
    onAnswered?.();
  }, [evidence, surface, onAnswered]);

  return (
    <GymArrivalCardView
      gymName={place.gymName}
      boards={boards}
      evidence={evidence}
      onSwitch={onSwitch}
      onDismiss={onDismiss}
    />
  );
}
