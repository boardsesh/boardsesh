import { getDiscoveredDeviceKey } from './scan-device-cache';
import type { DiscoveredDevice } from './types';

/** Loudest first: how a scan list sorts until it settles. */
export function sortBySignal(devices: ReadonlyArray<DiscoveredDevice>): DiscoveredDevice[] {
  return [...devices].sort((deviceA, deviceB) => deviceB.rssi - deviceA.rssi);
}

/** One row of a scan list as last drawn: enough to find its box again after the next advert. */
export type DrawnPickerRow = { deviceId: string; boxKey: string };

export function drawnPickerRows(devices: ReadonlyArray<DiscoveredDevice>): DrawnPickerRow[] {
  return devices.map((device) => ({ deviceId: device.deviceId, boxKey: getDiscoveredDeviceKey(device) }));
}

/**
 * Keep a scan list in the order it was drawn, so the row under a climber's
 * finger is the row they meant (#9475). Rows already drawn keep their places
 * whatever their signal does, and boxes heard since join the end in the order
 * given. The one exception is `goesFirst`: the board this picker is for moves
 * to the top when a lookup names it, which happens once for a box.
 *
 * A box is the same row under a new peripheral id (its name carries its serial)
 * and under a late name (its id is unchanged), so either one finds its place.
 */
export function keepDrawnOrder(
  devices: ReadonlyArray<DiscoveredDevice>,
  drawn: ReadonlyArray<DrawnPickerRow>,
  goesFirst: (device: DiscoveredDevice) => boolean,
): DiscoveredDevice[] {
  const placeByDeviceId = new Map(drawn.map((row, place) => [row.deviceId, place]));
  const placeByBoxKey = new Map(drawn.map((row, place) => [row.boxKey, place]));
  const placed = devices.map((device) => ({
    device,
    first: goesFirst(device),
    place: placeByDeviceId.get(device.deviceId) ?? placeByBoxKey.get(getDiscoveredDeviceKey(device)) ?? drawn.length,
  }));
  // Array sort is stable, so boxes heard since keep the order given.
  placed.sort((rowA, rowB) => Number(rowB.first) - Number(rowA.first) || rowA.place - rowB.place);
  return placed.map(({ device }) => device);
}
