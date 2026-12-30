import { describe, expect, it } from 'vitest';
import { drawnPickerRows, keepDrawnOrder, sortBySignal } from '../drawn-picker-order';
import type { DiscoveredDevice } from '../types';

const box = (deviceId: string, rssi: number, name = `Kilter Board#${deviceId}@3`): DiscoveredDevice => ({
  deviceId,
  name,
  rssi,
});
const ids = (devices: DiscoveredDevice[]) => devices.map((device) => device.deviceId);
const nobodyFirst = () => false;

describe('keepDrawnOrder', () => {
  it('keeps drawn rows in place when their signals cross', () => {
    const drawn = drawnPickerRows([box('A', -40), box('B', -60), box('C', -80)]);
    const crossed = sortBySignal([box('A', -90), box('B', -60), box('C', -45)]);
    expect(ids(crossed)).toEqual(['C', 'B', 'A']);
    expect(ids(keepDrawnOrder(crossed, drawn, nobodyFirst))).toEqual(['A', 'B', 'C']);
  });

  it('puts boxes heard since at the end, in the order given', () => {
    const drawn = drawnPickerRows([box('A', -70)]);
    const heard = sortBySignal([box('A', -70), box('quiet', -60), box('loud', -30)]);
    expect(ids(keepDrawnOrder(heard, drawn, nobodyFirst))).toEqual(['A', 'loud', 'quiet']);
  });

  it('moves only the box that goes first', () => {
    const drawn = drawnPickerRows([box('A', -40), box('B', -50), box('C', -60)]);
    const devices = [box('C', -60), box('B', -50), box('A', -40)];
    expect(ids(keepDrawnOrder(devices, drawn, (device) => device.deviceId === 'C'))).toEqual(['C', 'A', 'B']);
  });

  it('keeps the place of a box that comes back under a new peripheral id', () => {
    const drawn = drawnPickerRows([box('old-id', -40, 'Kilter Board#K-1@3'), box('B', -50)]);
    const devices = [box('B', -30), box('new-id', -70, 'Kilter Board#K-1@3')];
    expect(ids(keepDrawnOrder(devices, drawn, nobodyFirst))).toEqual(['new-id', 'B']);
  });

  it('keeps the place of a box whose full name arrives late', () => {
    const drawn = drawnPickerRows([box('A', -40, 'Kilter Board'), box('B', -50)]);
    const devices = [box('B', -30), box('A', -70, 'Kilter Board#K-1@3')];
    expect(ids(keepDrawnOrder(devices, drawn, nobodyFirst))).toEqual(['A', 'B']);
  });

  it('keeps two boxes with the same bare name apart', () => {
    const drawn = drawnPickerRows([box('A', -40, 'MoonBoard'), box('B', -50, 'MoonBoard')]);
    const devices = [box('B', -30, 'MoonBoard'), box('A', -70, 'MoonBoard')];
    expect(ids(keepDrawnOrder(devices, drawn, nobodyFirst))).toEqual(['A', 'B']);
  });
});
