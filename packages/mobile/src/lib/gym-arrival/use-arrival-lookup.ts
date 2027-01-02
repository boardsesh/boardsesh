// Names the boxes the app-open scan heard. The same parts as the board picker's
// In range slot (use-quickstart-scan.ts), put together for a scan nobody is
// waiting on: one lookup for a burst of boxes rather than one a box, and never
// with request cards, which spend the climber's lookup allowance.

import { useEffect, useMemo, useState } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import {
  quickstartLookupState,
  type QuickstartLookupState,
  type QuickstartRow,
} from '../../components/board-discovery/quickstart-scan-rows';
import type { AdvertisedBoardTypes } from '../ble/advertised-board-type';
import type { QuickstartScanDevice } from '../ble/quickstart-scan-device';
import type { RecognizedBoardDevices } from '../ble/recognized-board-devices-store';
import { selectBleBoardCandidates } from '../ble/select-board-candidates';
import { useMyBoardSerialConfigs } from '../ble/use-my-board-serial-configs';
import { useBoardsBySerialNumbers } from '../graphql/hooks';
import { buildArrivalRows, serialsToLookUp } from './arrival-rows';

/** How long no new serial may be heard before the ones so far are looked up. */
export const SERIAL_SETTLE_MS = 700;

const NO_SERIALS: string[] = [];
const NO_BOARDS: readonly UserBoard[] = [];

const isSameList = (first: readonly string[], second: readonly string[]): boolean =>
  first.length === second.length && first.every((serial, index) => serial === second[index]);

export function useArrivalLookup({
  devices,
  advertisedTypes,
  enabled,
  listening,
  recognizedDevices,
  knownBoards,
}: {
  devices: readonly QuickstartScanDevice[];
  advertisedTypes: AdvertisedBoardTypes;
  /** False asks nothing: no scan this opening, or the climber's own board was heard. */
  enabled: boolean;
  /** The scan still runs, so more serials may come. */
  listening: boolean;
  recognizedDevices: RecognizedBoardDevices;
  knownBoards: readonly UserBoard[];
}): { rows: QuickstartRow[]; lookup: QuickstartLookupState } {
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const heardSerials = useMemo(() => (enabled ? serialsToLookUp(devices) : NO_SERIALS), [devices, enabled]);
  const [serials, setSerials] = useState<string[]>(NO_SERIALS);
  const isSettled = isSameList(serials, heardSerials);
  useEffect(() => {
    if (isSettled) {
      return;
    }
    if (!listening || heardSerials.length === 0) {
      setSerials(heardSerials);
      return;
    }
    const timer = setTimeout(() => setSerials(heardSerials), SERIAL_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [heardSerials, isSettled, listening]);

  const typesAsked = useMemo<AdvertisedBoardTypes>(
    () => new Map([...advertisedTypes].filter(([serial]) => serials.includes(serial))),
    [advertisedTypes, serials],
  );
  const boardLookup = useBoardsBySerialNumbers(serials, typesAsked);
  const { data: boards } = boardLookup;
  const { data: serialConfigs, isResolving: isResolvingPreferences } = useMyBoardSerialConfigs(serials);
  const answered = quickstartLookupState({
    serialCount: serials.length,
    hasResult: boards !== undefined,
    failed: boardLookup.isError || boardLookup.fetchStatus === 'paused',
    resolving: boardLookup.isLoading || isResolvingPreferences,
  });
  const lookup = isSettled ? answered : 'pending';
  const lookupBoards = useMemo(
    () => selectBleBoardCandidates(boards ?? NO_BOARDS, serialConfigs, typesAsked).filter(isBoardConfigVisible),
    [boards, serialConfigs, typesAsked, isBoardConfigVisible],
  );
  const rows = useMemo(
    () =>
      buildArrivalRows({
        devices,
        lookup,
        lookupBoards,
        recognizedDevices,
        knownBoards: knownBoards.filter(isBoardConfigVisible),
      }),
    [devices, lookup, lookupBoards, recognizedDevices, knownBoards, isBoardConfigVisible],
  );
  return { rows, lookup };
}
