import { useEffect, useMemo, useRef, useState } from 'react';
import { drawnPickerRows, keepDrawnOrder, type DrawnPickerRow } from '../../lib/ble/drawn-picker-order';
import type { DiscoveredDevice } from '../../lib/ble/types';

/**
 * How long a scan list may still sort itself, from its first row on screen.
 * Boxes turn up one advert at a time and their names one lookup later, so the
 * first moments are what puts the loudest board near the top.
 */
export const SCAN_ORDER_SETTLE_MS = 1_500;

const noneGoFirst = () => false;

/**
 * Holds a scan list's rows still once the climber has had time to aim at one.
 * `sortedDevices` is the list as it would sort now. It is used as it is until
 * SCAN_ORDER_SETTLE_MS after the first row shows; from then on rows keep the
 * places they were drawn in (`keepDrawnOrder`). A list off screen, or emptied,
 * starts over.
 */
export function useSteadyScanOrder(
  sortedDevices: DiscoveredDevice[],
  shown: boolean,
  goesFirst: (device: DiscoveredDevice) => boolean = noneGoFirst,
): DiscoveredDevice[] {
  const settling = shown && sortedDevices.length > 0;
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!settling) {
      return undefined;
    }
    const timer = setTimeout(() => setSettled(true), SCAN_ORDER_SETTLE_MS);
    return () => {
      clearTimeout(timer);
      setSettled(false);
    };
  }, [settling]);

  const holds = settled && settling;
  // The rows as last committed, which is what the climber sees.
  const drawnRef = useRef<DrawnPickerRow[]>([]);
  const steadyDevices = useMemo(
    () => (holds ? keepDrawnOrder(sortedDevices, drawnRef.current, goesFirst) : sortedDevices),
    [holds, sortedDevices, goesFirst],
  );
  useEffect(() => {
    drawnRef.current = drawnPickerRows(steadyDevices);
  }, [steadyDevices]);
  return steadyDevices;
}
