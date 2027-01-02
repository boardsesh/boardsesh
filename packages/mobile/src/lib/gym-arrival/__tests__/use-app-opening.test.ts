// @vitest-environment jsdom
import { useEffect } from 'react';
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ isBackgrounded: false, listeners: new Set<() => void>() }));

vi.mock('../../app-visibility', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    phone.listeners.add(listener);
    return () => void phone.listeners.delete(listener);
  };
  return { useIsAppBackgrounded: () => useSyncExternalStore(subscribe, () => phone.isBackgrounded) };
});
vi.mock('../../ble/bluetooth-status-store', () => ({ useBluetoothConnectedStatus: () => false }));
vi.mock('../../../providers/bluetooth-provider', () => ({ useOptionalBluetoothContext: () => null }));
vi.mock('../../../providers/quantum-bluetooth-context', () => ({ useOptionalQuantumBluetoothState: () => null }));
vi.mock('../../../providers/queue-provider', () => ({ useQueueSessionId: () => ({ sessionId: null }) }));
vi.mock('../../spray/wled-ble-link', () => ({ useIsWledBleLinkOpen: () => false }));

import { useIsAppBackgrounded } from '../../app-visibility';
import { useAppOpening } from '../use-arrival-gates';

const setBackgrounded = (isBackgrounded: boolean) =>
  act(() => {
    phone.isBackgrounded = isBackgrounded;
    phone.listeners.forEach((listener) => listener());
  });

it('has counted the return by the time an effect hears of it', () => {
  const heard: [isBackgrounded: boolean, opening: number][] = [];
  const { result } = renderHook(() => {
    const isBackgrounded = useIsAppBackgrounded();
    const opening = useAppOpening();
    useEffect(() => {
      heard.push([isBackgrounded, opening]);
      // Only on a return, as the runtime's own effects run: the count it finds is the one under test.
    }, [isBackgrounded]);
    return opening;
  });
  setBackgrounded(true);
  expect(result.current).toBe(0);
  setBackgrounded(false);
  setBackgrounded(true);
  setBackgrounded(false);
  expect(result.current).toBe(2);
  expect(heard).toEqual([
    [false, 0],
    [true, 0],
    [false, 1],
    [true, 1],
    [false, 2],
  ]);
});
