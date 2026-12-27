// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLinkQuestions } from '../use-link-questions';

type Listener = (state: string) => void;
const phone = vi.hoisted(() => ({
  choose: vi.fn(),
  settings: vi.fn(),
  listeners: new Set<(state: string) => void>(),
}));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_event: string, listener: Listener) => {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
  },
}));
vi.mock('react-i18next', () => {
  const t = (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ');
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: phone.settings }));
vi.mock('../../../providers/dialog-provider', () => ({ useChoose: () => phone.choose }));

const ask = () => renderHook(() => useLinkQuestions()).result.current;
const values = () => phone.choose.mock.lastCall?.[0].options.map(({ value }: { value: string }) => value);
const become = (state: string) => phone.listeners.forEach((listener) => listener(state));

beforeEach(() => {
  vi.resetAllMocks();
  phone.listeners.clear();
  phone.settings.mockResolvedValue(true);
});
afterEach(cleanup);

it('says how much room the copies take, or only that they take some', async () => {
  phone.choose.mockResolvedValue('copy');
  expect(await ask()({ about: 'many', count: 60, bytes: 2_100_000_000 })).toBe('copy');
  expect(phone.choose.mock.lastCall?.[0].message).toBe('linking.manyBody linking.copySize 2.1 GB');
  expect(values()).toEqual(['copy', 'leave']);
  await ask()({ about: 'access', count: 2, bytes: null });
  expect(phone.choose.mock.lastCall?.[0].message).toBe('linking.accessBody linking.copySpace');
  expect(values()).toEqual(['access', 'settings', 'copy', 'leave']);
});

it('waits until they are back from Settings before anybody looks again', async () => {
  phone.choose.mockResolvedValue('settings');
  const answered = vi.fn();
  const answer = ask()({ about: 'access', count: 2, bytes: null }).then(answered);
  await vi.waitFor(() => expect(phone.settings).toHaveBeenCalledOnce());
  // Closing the question itself can make the app active once more.
  become('active');
  become('background');
  await Promise.resolve();
  expect(answered).not.toHaveBeenCalled();
  become('active');
  await answer;
  expect(answered).toHaveBeenCalledWith('again');
  expect(phone.listeners.size).toBe(0);
});

it('asks again at once when Settings did not open', async () => {
  phone.choose.mockResolvedValue('settings');
  phone.settings.mockResolvedValue(false);
  expect(await ask()({ about: 'access', count: 2, bytes: null })).toBe('again');
  expect(phone.listeners.size).toBe(0);
});
