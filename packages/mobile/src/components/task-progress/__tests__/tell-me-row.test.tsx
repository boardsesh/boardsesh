// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  os: 'ios',
  version: '26.0' as string | number,
  answer: { status: 'undetermined', canAskAgain: true },
  listeners: new Set<(state: string) => void>(),
  register: vi.fn(),
  token: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: vi.fn(), remove: vi.fn(), getAllKeys: () => [] }),
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, listener: (state: string) => void) => {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
  },
  Platform: {
    get OS() {
      return phone.os;
    },
    get Version() {
      return phone.version;
    },
  },
}));
vi.mock('expo-notifications', () => ({ getPermissionsAsync: async () => phone.answer }));
vi.mock('../../../lib/auth-store', () => ({ getAuthToken: phone.token }));
vi.mock('../../../notifications/device-registration', () => ({ registerNotificationDevice: phone.register }));
vi.mock('../../../lib/background-work/shared-work', () => ({
  downloadWork: { isAvailable: () => false },
  postingWork: {},
  scanWork: {},
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: phone.openSettings }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../InsetGroupedList', () => ({ InsetGroupedList: ({ children }: { children: unknown }) => children }));
vi.mock('../../InsetGroupedActionRow', () => ({
  InsetGroupedActionRow: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));

import { failed, task } from '../../../lib/long-tasks/__tests__/task-fixture';
import { longTasks } from '../../../lib/long-tasks/registry';
import { TellMeRow } from '../TellMeRow';

const IDS = ['a'];
const ASK = 'mobile.longTasks.tellMe.ask';
const SETTINGS = 'mobile.longTasks.tellMe.settings';
const DENIED = { status: 'denied', canAskAgain: false };
const GRANTED = { status: 'granted', canAskAgain: false };
const row = () => screen.queryByRole('button')?.textContent ?? null;
const settle = (change = () => {}) =>
  act(async () => {
    change();
  });
const open = async () => {
  render(<TellMeRow ids={IDS} />);
  await settle();
};
const running = task('a', { kind: 'board-download' });

beforeEach(() => {
  vi.clearAllMocks();
  phone.token.mockResolvedValue('token');
  Object.assign(phone, { os: 'ios', version: '26.0', answer: { status: 'undetermined', canAskAgain: true } });
  longTasks.setOwner('alex');
  longTasks.upsert(running);
});
afterEach(async () => {
  cleanup();
  await settle(() => longTasks.forgetAccounts());
});

it('offers to tell them, and asks the phone only on a tap', async () => {
  await open();
  expect(row()).toBe(ASK);
  expect(phone.register).not.toHaveBeenCalled();
  phone.register.mockImplementation(async () => void (phone.answer = GRANTED));
  await settle(() => fireEvent.click(screen.getByRole('button')));
  expect(phone.register).toHaveBeenCalledExactlyOnceWith(true);
  expect(row()).toBeNull();
});

it('leads to the settings after a no, and goes once they turned it on there', async () => {
  await open();
  phone.register.mockImplementation(async () => void (phone.answer = DENIED));
  await settle(() => fireEvent.click(screen.getByRole('button')));
  expect(row()).toBe(SETTINGS);
  fireEvent.click(screen.getByRole('button'));
  expect(phone.openSettings).toHaveBeenCalledOnce();
  expect(phone.register).toHaveBeenCalledOnce();
  phone.answer = GRANTED;
  await settle(() => phone.listeners.forEach((listener) => listener('active')));
  expect(row()).toBeNull();
});

it.each([
  ['still offers it after a tap that asked nothing, signed out', async () => null, ASK],
  ['still offers it when the sign-in cannot be read', async () => Promise.reject(new Error('locked')), ASK],
  ['leads to the settings when the phone was asked and says no more', async () => 'token', SETTINGS],
])('%s', async (_name, token, expected) => {
  phone.token.mockImplementation(token);
  phone.register.mockResolvedValue(false);
  await open();
  await settle(() => fireEvent.click(screen.getByRole('button')));
  expect(row()).toBe(expected);
});

it.each([
  ['it is allowed already', () => void (phone.answer = GRANTED)],
  ['Android has no such question', () => void Object.assign(phone, { os: 'android', version: 32 })],
  ['it is a browser', () => void (phone.os = 'web')],
  ['the task tells nothing', () => longTasks.upsert({ ...running, notifyOnDone: 'never' })],
  ['the task is gone', () => longTasks.remove('a')],
])('is not there when %s', async (_name, set) => {
  set();
  await open();
  expect(row()).toBeNull();
  expect(phone.register).not.toHaveBeenCalled();
});

it('is there on Android 13', async () => {
  Object.assign(phone, { os: 'android', version: 33 });
  await open();
  expect(row()).toBe(ASK);
});

it('goes when the last task that would tell ends', async () => {
  await open();
  await settle(() => longTasks.upsert(failed('a', { kind: 'board-download' })));
  expect(row()).toBeNull();
});
