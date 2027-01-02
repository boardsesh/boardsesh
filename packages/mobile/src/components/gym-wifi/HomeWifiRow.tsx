import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { gymWifiRowDismissed, gymWifiRowShown } from '@boardsesh/analytics';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { track } from '../../lib/analytics';
import { arrivalOpening } from '../../lib/gym-arrival/arrival-store';
import { useVisitedGym } from '../../lib/gym-arrival/use-visited-gym';
import { answerWifiRow, useIsWifiRowAnswered } from '../../lib/guest-wifi/answered-wifi-rows';
import type { GymGuestWifi } from '../../lib/guest-wifi/guest-wifi-requests';
import { useGymGuestWifi } from '../../lib/guest-wifi/use-gym-guest-wifi';
import { useToast } from '../../providers/toast-provider';
import { useHomeArrival } from '../gym-arrival/use-home-arrival';
import { useHeldByTouch } from '../home/home-touch';
import { GymWifiRowView } from './GymWifiRowView';
import { useGymWifi, type WifiNews } from './use-gym-wifi';

/** The row pushes the quick tiles down. A tap meant for one of them lands within this long, and does nothing. */
export const ROW_ARMS_AFTER_MS = 500;

/** The app opening that last counted the row. */
let countedIn: number | null = null;

/**
 * The Wi-Fi of the gym the climber is at, under Climb and Session. Only with a network they can join from here: where
 * staff keep the password at the desk, the gym's page says so. Never while the "You're at" card asks about the board,
 * and not again once they joined or hid it.
 */
export const HomeWifiRow = memo(function HomeWifiRow() {
  const viewerId = useViewerUserId();
  const gymUuid = useVisitedGym(viewerId);
  const network = useGymGuestWifi(gymUuid, viewerId);
  const isAnswered = useIsWifiRowAnswered(viewerId, network);
  const isCardShown = useHomeArrival() !== null;
  const canBeJoined = network !== null && network.passwordAccess !== 'ASK_STAFF';
  const isDue = viewerId !== null && canBeJoined && !isAnswered && !isCardShown;
  // It comes seconds after the app opened, and moves what is under it, so only with no finger on the screen.
  const [isLetIn, setIsLetIn] = useState(false);
  const isHeld = useHeldByTouch(isDue && !isLetIn);
  useEffect(() => {
    setIsLetIn((was) => isDue && (was || !isHeld));
  }, [isDue, isHeld]);

  if (!isDue || !isLetIn) {
    return null;
  }
  return <LiveWifiRow key={`${viewerId}:${network.gymUuid}:${network.updatedAt}`} {...{ viewerId, network }} />;
});

function LiveWifiRow({ viewerId, network }: { viewerId: string; network: GymGuestWifi }) {
  const isFocused = useIsFocused();
  const { showToast } = useToast();
  const tell = useCallback(({ text, tone }: WifiNews) => showToast(text, tone), [showToast]);
  const { task, onJoin } = useGymWifi({ network, viewerId, surface: 'home', tell });

  const isArmed = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      isArmed.current = true;
    }, ROW_ARMS_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isFocused || countedIn === arrivalOpening()) {
      return;
    }
    const timer = setTimeout(() => {
      countedIn = arrivalOpening();
      const event = gymWifiRowShown();
      track(event.name, event.properties);
    }, ROW_ARMS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [isFocused]);

  const join = useCallback(() => {
    if (isArmed.current) {
      onJoin();
    }
  }, [onJoin]);
  const dismiss = useCallback(() => {
    if (!isArmed.current) {
      return;
    }
    answerWifiRow(viewerId, network);
    const event = gymWifiRowDismissed();
    track(event.name, event.properties);
  }, [viewerId, network]);

  return <GymWifiRowView ssid={network.ssid} isJoining={task === 'join'} onJoin={join} onDismiss={dismiss} />;
}
