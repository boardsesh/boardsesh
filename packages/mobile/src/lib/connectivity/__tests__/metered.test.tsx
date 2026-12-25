// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

type Network = { type: string; details: { isConnectionExpensive?: boolean } | null };
const phone = vi.hoisted(() => ({ network: null as ((network: Network) => void) | null }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: (listener: (network: Network) => void) => {
      phone.network = listener;
      return () => (phone.network = null);
    },
  },
}));
import { useIsMetered } from '../metered';

it('counts every network as one that costs money until the phone has said otherwise, and follows it', () => {
  const { result, unmount } = renderHook(() => useIsMetered());
  const told = [result.current];
  for (const network of [
    { type: 'wifi', details: { isConnectionExpensive: false } },
    { type: 'cellular', details: {} },
    { type: 'wifi', details: { isConnectionExpensive: true } },
    { type: 'ethernet', details: null },
  ]) {
    act(() => phone.network?.(network));
    told.push(result.current);
  }
  expect(told).toEqual([true, false, true, true, false]);
  unmount();
  expect(phone.network).toBeNull();
});
