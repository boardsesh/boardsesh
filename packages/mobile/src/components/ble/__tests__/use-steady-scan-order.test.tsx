// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sortBySignal } from '../../../lib/ble/drawn-picker-order';
import { isPickerTarget } from '../../../lib/ble/picker-device-target';
import type { ResolvedBoardEntry } from '../../../lib/ble/resolve-serials';
import type { DiscoveredDevice } from '../../../lib/ble/types';
import { SCAN_ORDER_SETTLE_MS, useSteadyScanOrder } from '../use-steady-scan-order';

const box = (deviceId: string, rssi: number): DiscoveredDevice => ({
  deviceId,
  name: `Kilter Board#${deviceId}@3`,
  rssi,
});
type Props = { devices: DiscoveredDevice[]; shown: boolean; goesFirst?: (device: DiscoveredDevice) => boolean };

function renderOrder(initialProps: Props) {
  const hook = renderHook(({ devices, shown, goesFirst }: Props) => useSteadyScanOrder(devices, shown, goesFirst), {
    initialProps,
  });
  return { ...hook, ids: () => hook.result.current.map((device) => device.deviceId) };
}

const settle = () =>
  act(() => {
    vi.advanceTimersByTime(SCAN_ORDER_SETTLE_MS);
  });

describe('useSteadyScanOrder', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('follows the signal while the list settles, then holds every row (#9475)', () => {
    const order = renderOrder({ devices: sortBySignal([box('A', -40), box('B', -70)]), shown: true });
    order.rerender({ devices: sortBySignal([box('A', -80), box('B', -50)]), shown: true });
    expect(order.ids()).toEqual(['B', 'A']);

    settle();
    order.rerender({ devices: sortBySignal([box('A', -30), box('B', -90)]), shown: true });
    expect(order.ids()).toEqual(['B', 'A']);
    order.rerender({ devices: sortBySignal([box('A', -90), box('B', -30)]), shown: true });
    expect(order.ids()).toEqual(['B', 'A']);
  });

  it('hands on the new readings, so the bars still move', () => {
    const order = renderOrder({ devices: [box('A', -40), box('B', -70)], shown: true });
    settle();
    const louder = box('B', -30);
    order.rerender({ devices: sortBySignal([box('A', -40), louder]), shown: true });
    expect(order.result.current[1]).toBe(louder);
  });

  it('adds a box heard after settling under the rows already drawn', () => {
    const order = renderOrder({ devices: [box('A', -70)], shown: true });
    settle();
    order.rerender({ devices: sortBySignal([box('A', -70), box('late', -30)]), shown: true });
    expect(order.ids()).toEqual(['A', 'late']);
    order.rerender({ devices: sortBySignal([box('A', -70), box('late', -30), box('later', -20)]), shown: true });
    expect(order.ids()).toEqual(['A', 'late', 'later']);
  });

  it('moves the board the picker is for to the top once, when a late lookup names it', () => {
    const target = { boardUuid: 'wall', boardName: 'kilter' };
    const named = new Map<string, ResolvedBoardEntry>([
      [
        'B',
        {
          kind: 'recorded',
          config: {
            serialNumber: 'B',
            boardName: 'kilter',
            boardUuid: 'wall',
            boardSlug: null,
            layoutId: 1,
            sizeId: 10,
            setIds: '1,20',
            apiLevel: 3,
            updatedAt: '2026-12-29T00:00:00Z',
          },
        },
      ],
    ]);
    const devices = [box('A', -40), box('B', -50), box('C', -60)];
    const order = renderOrder({ devices, shown: true });
    settle();
    const goesFirst = (device: DiscoveredDevice) => isPickerTarget(device, named, target);
    order.rerender({ devices, shown: true, goesFirst });
    expect(order.ids()).toEqual(['B', 'A', 'C']);
    // A lookup that takes the name back leaves the row where it now is.
    order.rerender({ devices: [...devices], shown: true });
    expect(order.ids()).toEqual(['B', 'A', 'C']);
  });

  it('does not settle off screen, and starts over when the list empties', () => {
    const order = renderOrder({ devices: [box('A', -40), box('B', -70)], shown: false });
    settle();
    order.rerender({ devices: [box('B', -30), box('A', -80)], shown: true });
    expect(order.ids()).toEqual(['B', 'A']);
    settle();
    order.rerender({ devices: [box('A', -30), box('B', -80)], shown: true });
    expect(order.ids()).toEqual(['B', 'A']);
    order.rerender({ devices: [], shown: true });
    order.rerender({ devices: [box('A', -30), box('B', -80)], shown: true });
    expect(order.ids()).toEqual(['A', 'B']);
  });
});
