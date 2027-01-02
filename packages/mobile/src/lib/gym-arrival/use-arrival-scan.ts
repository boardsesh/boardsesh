// Listens for boards once each time the app opens or returns, and hands what it
// heard to the decision (arrival-decision.ts) and the store. Shows nothing and
// changes no board.
//
// Lifecycle:
//   - One scan an opening, after the first paint (`scheduleIdleTask`). It waits
//     out the 30 s cooldown it shares with the board picker; a quick hop out of
//     the app and back reads the last scan again instead.
//   - It never asks for Bluetooth: `start('app_open')` reads the permission and
//     ends there unless it is already given (use-board-scan.ts).
//   - It never runs during a session or while a stored one may still come back,
//     nor while a board is connected or connecting, nor in the background. The
//     gates are read again right before the radio starts, and closing one ends
//     a running scan. Every other scan takes the radio from it (ble-scan-slot.ts).
//   - It ends as soon as it hears the climber's own board.
//   - A box with no serial, or no board named at all, also reads the position once
//     (use-arrival-gps.ts). A serial's answer never waits for it.
//   - On an iPhone it also asks which known gym Wi-Fi the phone is on
//     (use-arrival-wifi.ts). A serial's answer never waits for it. With the climber's
//     own board heard it names no gym any more, and only learns from that board.
//   - What it finds early is a guess: `settled` says when the scan has listened for
//     5 seconds and every box heard is looked up, and nothing may act before that.
//   - Unmounting (sign-out, another account, a kill switch) takes the finding down.
//   - iOS 'inactive' (Control Center, a call banner) is not the background: a
//     scan goes on through it, and only a new one waits for it to pass.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { QuickstartLookupState, QuickstartRow } from '../../components/board-discovery/quickstart-scan-rows';
import { useClimberBoards } from '../../hooks/use-climber-boards';
import { isAppActiveNow, useIsAppActive, useIsAppBackgrounded } from '../app-visibility';
import {
  BOARD_SCAN_COOLDOWN_MS,
  lastBoardScanEndedAt,
  MIN_TRUSTED_LISTEN_MS,
  noteAppOpenScanEnded,
  reusableAppOpenScan,
} from '../ble/recent-board-scan';
import type { QuickstartScanDevice } from '../ble/quickstart-scan-device';
import { useRecognizedBoardDevices, type RecognizedBoardDevices } from '../ble/recognized-board-devices-store';
import { useBoardScan } from '../ble/use-board-scan';
import { useActiveBoard } from '../graphql/use-active-board';
import { getCredentialGeneration } from '../privacy/privacy-cache';
import { scheduleIdleTask } from '../schedule-idle-task';
import { decideArrival, type ArrivalWifiGym } from './arrival-decision';
import { isKnownToBeApart, isSamePlace, placeOfActiveBoard, placeOfBoard, type ArrivalPlace } from './arrival-place';
import { isOutOfReach } from './arrival-gyms';
import { gymBySerial, presenceAt } from './arrival-presence';
import { hasUnknownSerial, isBoardHeard, notLookedUp, positionNeed } from './arrival-rows';
import {
  ARRIVAL_MAX_AGE_MS,
  beginArrivalOpening,
  getArrivalVisit,
  getUndoneSwitches,
  hasPickedThisOpening,
  notePresence,
  openArrivalsFor,
  publishArrival,
  reopenArrivalsAfterSignIn,
  unsettleArrival,
  withdrawArrival,
} from './arrival-store';
import { useArrivalGps } from './use-arrival-gps';
import { useAppOpening, useArrivalLink, useArrivalSession } from './use-arrival-gates';
import { useArrivalLookup } from './use-arrival-lookup';
import { useArrivalWifi } from './use-arrival-wifi';

/** How long after the first box heard the scan waits for a closer or a better answer. */
export const FIRST_ANSWER_HOLD_MS = 2_000;

/** Every box heard has been looked up, or this phone knows it without. */
function isEveryBoxNamed(
  lookup: QuickstartLookupState,
  devices: readonly QuickstartScanDevice[],
  recognizedDevices: RecognizedBoardDevices,
): boolean {
  return lookup !== 'pending' && !hasUnknownSerial(notLookedUp(devices, lookup), recognizedDevices);
}

/** When the scan behind the devices listened, and for which opening it counts. */
type ScanRun = { opening: number; startedAtMs: number; endedAtMs: number | null };

/** `userId`: who is signed in. Fixed for the life of the mount (ArrivalRuntime keys on it). */
export function useArrivalScan(userId: string): void {
  useEffect(() => {
    openArrivalsFor(userId);
    return withdrawArrival;
  }, [userId]);

  const opening = useAppOpening();
  const isActive = useIsAppActive();
  const isBackgrounded = useIsAppBackgrounded();
  const session = useArrivalSession();
  const link = useArrivalLink();
  const mayListen = session === 'none' && link === 'none' && !isBackgrounded;
  const mayStart = mayListen && isActive;
  const mayStartRef = useRef(mayStart);
  mayStartRef.current = mayStart;

  // Asked right before the radio starts: the checks before it take a while, and
  // the climber may have tapped the bulb or left meanwhile.
  const mayStartRadio = useCallback(() => mayStartRef.current && isAppActiveNow(), []);
  const { status, devices, advertisedTypes, start, adopt, finish } = useBoardScan({ mayStartRadio });
  const isScanning = status === 'scanning';
  const [run, setRun] = useState<ScanRun | null>(null);
  const openingRef = useRef(opening);
  openingRef.current = opening;
  const devicesRef = useRef(devices);
  devicesRef.current = devices;
  const scannedOpeningRef = useRef<number | null>(null);

  // Not at launch: nothing is left over then, and the climber may have picked a
  // board before this mounted.
  useEffect(() => {
    if (opening > 0) {
      beginArrivalOpening();
    }
  }, [opening]);

  useEffect(() => {
    if (!isScanning) {
      return;
    }
    const startedAtMs = Date.now();
    const credential = getCredentialGeneration();
    scannedOpeningRef.current = openingRef.current;
    reopenArrivalsAfterSignIn(userId);
    setRun({ opening: openingRef.current, startedAtMs, endedAtMs: null });
    return () => {
      const endedAtMs = Date.now();
      noteAppOpenScanEnded({ devices: devicesRef.current, startedAtMs, endedAtMs }, credential);
      setRun((running) => (running === null ? null : { ...running, endedAtMs }));
    };
  }, [isScanning, userId]);

  useEffect(() => {
    if (!mayStart || scannedOpeningRef.current === opening) {
      return;
    }
    const lastScan = reusableAppOpenScan(Date.now());
    if (lastScan) {
      scannedOpeningRef.current = opening;
      adopt(lastScan);
      setRun({ opening, startedAtMs: lastScan.startedAtMs, endedAtMs: lastScan.endedAtMs });
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let idleTask: { cancel: () => void } | undefined;
    const startAfterCooldown = () => {
      const lastEndedAtMs = lastBoardScanEndedAt();
      const waitMs = lastEndedAtMs === null ? 0 : lastEndedAtMs + BOARD_SCAN_COOLDOWN_MS - Date.now();
      if (waitMs > 0) {
        // Asked again after the wait: the picker may have scanned meanwhile.
        timer = setTimeout(startAfterCooldown, waitMs);
        return;
      }
      idleTask = scheduleIdleTask(() => {
        void start('app_open');
      });
    };
    startAfterCooldown();
    return () => {
      clearTimeout(timer);
      idleTask?.cancel();
    };
  }, [mayStart, opening, start, adopt]);

  const { data: activeBoard } = useActiveBoard();
  const { boards: myBoards } = useClimberBoards();
  const recognizedDevices = useRecognizedBoardDevices(true);
  const knownBoards = useMemo<readonly UserBoard[]>(
    () => (activeBoard ? [...myBoards, activeBoard] : myBoards),
    [myBoards, activeBoard],
  );
  const isCurrentRun = run !== null && run.opening === opening;
  const isActiveBoardHeard = useMemo(
    () => isCurrentRun && activeBoard != null && isBoardHeard(activeBoard, devices, recognizedDevices),
    [isCurrentRun, activeBoard, devices, recognizedDevices],
  );
  const { rows, lookup } = useArrivalLookup({
    devices,
    advertisedTypes,
    enabled: isCurrentRun && mayListen && !isActiveBoardHeard,
    listening: isScanning,
    recognizedDevices,
    knownBoards,
  });
  const heard = useMemo<QuickstartRow[]>(() => {
    if (!isActiveBoardHeard || !activeBoard) {
      return rows;
    }
    const recognizedBy = isBoardHeard(activeBoard, devices, []) ? 'serial' : 'device_id';
    return [{ kind: 'board', key: 'active', board: activeBoard, rssi: null, recognizedBy }];
  }, [isActiveBoardHeard, activeBoard, devices, rows]);

  const {
    gym: networkGym,
    isPending: isNetworkPending,
    learnFrom,
  } = useArrivalWifi({ userId, opening, enabled: isCurrentRun && mayListen, knownBoards });
  // The climber's own board has the last word on where they are, and waits for nothing.
  const wifiGym = isActiveBoardHeard ? null : networkGym;
  const isWifiPending = isNetworkPending && !isActiveBoardHeard;

  // A gym known by its Wi-Fi counts as a first box: its boards may say no serial.
  const hasFirstSign = isCurrentRun && isScanning && (devices.length > 0 || wifiGym !== null);
  const [holdIsOver, setHoldIsOver] = useState(false);
  useEffect(() => {
    if (!hasFirstSign) {
      return;
    }
    const timer = setTimeout(() => setHoldIsOver(true), FIRST_ANSWER_HOLD_MS);
    return () => {
      clearTimeout(timer);
      setHoldIsOver(false);
    };
  }, [hasFirstSign]);

  const listenedMs = run === null || run.endedAtMs === null ? 0 : run.endedAtMs - run.startedAtMs;
  // Not before the first answer is due: the climber's own board mostly speaks up
  // by then, and then nobody needs a position.
  const isFirstAnswerDue = isCurrentRun && (!isScanning || holdIsOver);
  const need =
    isFirstAnswerDue && mayListen && !isActiveBoardHeard
      ? positionNeed(rows, lookup, listenedMs >= MIN_TRUSTED_LISTEN_MS, { isPending: isWifiPending, gym: wifiGym })
      : null;
  const {
    gps,
    position,
    isPending: isPositionPending,
  } = useArrivalGps({
    userId,
    scanKey: run === null ? null : `${run.opening}:${run.startedAtMs}`,
    need,
    knownBoards,
  });
  const wifi = useMemo<ArrivalWifiGym | null>(
    () =>
      wifiGym === null ? null : { ...wifiGym, isOutOfReach: position !== null && isOutOfReach(position, wifiGym) },
    [wifiGym, position],
  );

  // A session or a board link answers the question by itself. The evidence goes
  // with it: a board let go an hour later must not bring back an old finding.
  useEffect(() => {
    if (session === 'none' && link === 'none') {
      return;
    }
    withdrawArrival();
    if (session === 'active' || link === 'connected') {
      setRun(null);
    }
  }, [session, link]);

  useEffect(() => {
    if (isScanning && !mayListen) {
      finish();
    }
  }, [isScanning, mayListen, finish]);

  // A scan cut short before this (another scan took the radio, the radio failed)
  // may have missed a closer board, so it never settles a finding.
  const isScanningThisOpening = isCurrentRun && isScanning;
  const [hasListenedEnough, setHasListenedEnough] = useState(false);
  useEffect(() => {
    if (!isScanningThisOpening) {
      return;
    }
    const timer = setTimeout(() => setHasListenedEnough(true), MIN_TRUSTED_LISTEN_MS);
    return () => {
      clearTimeout(timer);
      setHasListenedEnough(false);
    };
  }, [isScanningThisOpening]);
  // Where a box with no serial is can still turn one board into a choice of two.
  const isBoxPlaceOpen = need === 'box' && isPositionPending;
  const settled =
    isCurrentRun &&
    (hasListenedEnough || listenedMs >= MIN_TRUSTED_LISTEN_MS) &&
    !isBoxPlaceOpen &&
    // The gym's Wi-Fi can add a board to choose from, or say it is the active board's gym.
    !isWifiPending &&
    isEveryBoxNamed(lookup, devices, recognizedDevices);
  useEffect(() => {
    if (isCurrentRun && !settled) {
      unsettleArrival();
    }
  }, [isCurrentRun, settled]);

  // The climber's own board ends the scan, so nothing else is waited for then.
  const serialGymUuid = useMemo(
    () => (settled || isActiveBoardHeard ? gymBySerial(heard, position) : null),
    [settled, isActiveBoardHeard, heard, position],
  );
  useEffect(() => {
    if (serialGymUuid === null || learnFrom === null) {
      return;
    }
    // The gym the Wi-Fi names may be out of reach, or be listed twice. Then nothing is moved.
    const isListedTwice = (gym: ArrivalPlace) => {
      if (!isActiveBoardHeard) {
        return heard.some((row) => row.kind === 'board' && isSamePlace(placeOfBoard(row.board), gym));
      }
      // The active board can come without its position.
      const activePlace = placeOfActiveBoard(activeBoard, myBoards);
      return activePlace === null || !isKnownToBeApart(activePlace, gym);
    };
    const isUnsure =
      networkGym !== null &&
      (networkGym.gymUuid === serialGymUuid
        ? position !== null && isOutOfReach(position, networkGym)
        : isListedTwice({ ...networkGym, boardUuid: null }));
    // `heard` is the active board alone then, and serials are used twice.
    const isOtherBoardHeard =
      isActiveBoardHeard &&
      myBoards.some((board) => board.gymUuid !== serialGymUuid && isBoardHeard(board, devices, recognizedDevices));
    if (!isUnsure && !isOtherBoardHeard) {
      learnFrom(serialGymUuid);
    }
  }, [
    serialGymUuid,
    learnFrom,
    networkGym,
    position,
    heard,
    isActiveBoardHeard,
    activeBoard,
    myBoards,
    devices,
    recognizedDevices,
  ]);

  const hasAnswer = isActiveBoardHeard || (lookup !== 'pending' && (!isScanning || holdIsOver));
  useEffect(() => {
    if (!isCurrentRun || run === null || !mayListen || !hasAnswer || activeBoard === undefined) {
      return;
    }
    const nowMs = Date.now();
    if (run.endedAtMs !== null && nowMs - run.endedAtMs > ARRIVAL_MAX_AGE_MS) {
      return;
    }
    const decision = decideArrival({
      session,
      link,
      activeBoard,
      activePlace: placeOfActiveBoard(activeBoard, myBoards),
      evidence: { heard, gps, wifi },
      visit: getArrivalVisit(userId, nowMs),
      undone: getUndoneSwitches(userId),
      pickedThisOpening: hasPickedThisOpening(),
      climbsListTouched: false,
    });
    if (decision.outcome === 'none' && decision.reason === 'nothing_found') {
      // Silence says the climber has moved on only after a proper listen, and a
      // lookup with no signal says nothing at all. A position or the gym's Wi-Fi may
      // still say more.
      if (isPositionPending || isWifiPending || lookup === 'failed' || listenedMs < MIN_TRUSTED_LISTEN_MS) {
        return;
      }
    }
    publishArrival(decision, { userId, detectedAt: run.endedAtMs ?? run.startedAtMs, settled }, nowMs);
    const visit = getArrivalVisit(userId, nowMs);
    if (visit !== null) {
      const presence = presenceAt(visit.place, { serialGymUuid, gps, position });
      notePresence(userId, presence, nowMs, run.endedAtMs ?? nowMs);
    }
    if (isScanning && decision.outcome === 'none' && decision.reason === 'active_board_heard') {
      finish();
    }
  }, [
    userId,
    isCurrentRun,
    run,
    listenedMs,
    settled,
    mayListen,
    hasAnswer,
    lookup,
    activeBoard,
    session,
    link,
    myBoards,
    heard,
    gps,
    position,
    serialGymUuid,
    isPositionPending,
    wifi,
    isWifiPending,
    isScanning,
    finish,
  ]);
}
