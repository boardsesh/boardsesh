// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useBatchFetchPermission, useMayFetch } from '../use-may-fetch';

const phone = vi.hoisted(() => ({
  network: vi.fn<() => Promise<{ type: string; details: null; isConnected?: boolean }>>(),
  confirm: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('@react-native-community/netinfo', () => ({ default: { fetch: phone.network, refresh: phone.network } }));
vi.mock('../../../lib/attempts/cloud-downloads', () => ({}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it.each([true, false])('asks once when Wi-Fi drops between iCloud downloads (answer %s)', async (answer) => {
  phone.network
    .mockResolvedValueOnce({ type: 'wifi', details: null })
    .mockResolvedValue({ type: 'cellular', details: null });
  phone.confirm.mockResolvedValueOnce(answer).mockResolvedValueOnce(!answer);
  const { result } = renderHook(useBatchFetchPermission);
  const first = result.current(2);
  expect(await first()).toBe(true);
  expect(phone.confirm).not.toHaveBeenCalled();
  expect(await first()).toBe(answer);
  expect(await first()).toBe(answer);
  expect(phone.confirm).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ message: 'linked.dataBody', confirmLabel: 'cloud.getAll' }),
  );

  const next = result.current(1);
  expect(await next()).toBe(!answer);
  expect(phone.confirm).toHaveBeenCalledTimes(2);
  expect(phone.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ confirmLabel: 'linked.fetch' }));
});

it.each(['none', 'wifi'])(
  'withholds access during a disconnected %s handover and asks upon reconnect',
  async (type) => {
    phone.network
      .mockResolvedValueOnce({ type, details: null, isConnected: false })
      .mockResolvedValueOnce({ type: 'cellular', details: null, isConnected: true });
    phone.confirm.mockResolvedValueOnce(true);
    const { result } = renderHook(useBatchFetchPermission);
    const request = result.current(1);
    expect(await request()).toBe(false);
    expect(phone.confirm).not.toHaveBeenCalled();
    expect(await request()).toBe(true);
    expect(phone.confirm).toHaveBeenCalledOnce();
  },
);

it('skips a stale question without spending the next download’s answer', async () => {
  phone.network.mockResolvedValue({ type: 'cellular', details: null });
  phone.confirm.mockResolvedValue(true);
  const { result } = renderHook(useBatchFetchPermission);
  const request = result.current(2);
  expect(await request(() => false)).toBe(false);
  expect(phone.confirm).not.toHaveBeenCalled();
  expect(await request()).toBe(true);
  expect(phone.confirm).toHaveBeenCalledOnce();
});

it('checks that each download is still wanted after sharing the batch answer', async () => {
  phone.network.mockResolvedValue({ type: 'cellular', details: null });
  const reply = Promise.withResolvers<boolean>();
  phone.confirm.mockReturnValue(reply.promise);
  const { result } = renderHook(useBatchFetchPermission);
  const request = result.current(2);
  let active = true;
  const first = request(() => active);
  const second = request();
  await vi.waitFor(() => expect(phone.confirm).toHaveBeenCalledOnce());
  active = false;
  reply.resolve(true);
  expect(await first).toBe(false);
  expect(await second).toBe(true);
  expect(await request(() => false)).toBe(false);
  expect(phone.confirm).toHaveBeenCalledOnce();
});

it('still asks separately for individual videos', async () => {
  phone.network.mockResolvedValue({ type: 'cellular', details: null });
  phone.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const { result } = renderHook(useMayFetch);
  expect(await result.current()).toBe(false);
  expect(await result.current()).toBe(true);
  expect(phone.confirm).toHaveBeenCalledTimes(2);
});
