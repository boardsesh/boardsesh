import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { createElement, useSyncExternalStore, type ReactNode } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { ArrivalDecision } from '../../../lib/gym-arrival/arrival-decision';

// A climber's phone at a gym that shares its Wi-Fi: the real stores, requests and hooks, with the server, the native
// join, the clipboard and the dialogs as the test sets them. Import this before anything of the app.

type Action = { label?: string; disabled?: boolean; loading?: boolean; onPress: () => void };
type Dialog = { title: string; message?: string; confirmLabel: string };
const phone = vi.hoisted(() => ({
  viewerId: 'me' as string | null,
  isOffline: false,
  isCardUp: false,
  isSure: true,
  isFocused: true,
  onFocus: new Set<() => void>(),
  account: 1,
  /** What the system says to a join. */
  join: vi.fn(),
  clipboard: vi.fn(),
  openWifiSettings: vi.fn(),
  position: vi.fn(),
  askForLocation: vi.fn(),
  dialogs: [] as Dialog[],
  toasts: [] as string[],
  events: [] as unknown[],
  reported: [] as unknown[],
  went: [] as unknown[],
  bar: {} as { leading?: Action; trailing?: Action },
  isHeld: false,
  onHeld: (_event: { repeat: () => void }): unknown => undefined,
}));
const server = vi.hoisted(() => ({
  GymGuestWifi: vi.fn(),
  GymPageGuestWifi: vi.fn(),
  RevealGymGuestWifiPassword: vi.fn(),
  SaveGymGuestWifi: vi.fn(),
  RemoveGymGuestWifi: vi.fn(),
}));

export { phone, server };

/** Another page comes over this one, which stays where it is. */
export const coverPage = () =>
  act(() => {
    phone.isFocused = false;
    phone.onFocus.forEach((tell) => tell());
  });

/** What the stack does with a way out: asks the page first when it holds on. */
export function goAway(how: string) {
  const go = () => void phone.went.push(how);
  if (phone.isHeld) {
    phone.onHeld({ repeat: go });
  } else {
    go();
  }
}

vi.mock('react-native', async () => ({
  ...(await import('../../video-post/__tests__/fake-native')).reactNative,
  Linking: { sendIntent: phone.openWifiSettings },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-router', () => {
  const router = { canGoBack: () => true, back: () => goAway('back'), replace: () => goAway('home') };
  return {
    Stack: { Screen: ({ options }: { options: { title: string } }) => createElement('h1', null, options.title) },
    useIsFocused: () =>
      useSyncExternalStore(
        (tell) => {
          phone.onFocus.add(tell);
          return () => phone.onFocus.delete(tell);
        },
        () => phone.isFocused,
      ),
    useRouter: () => router,
    usePreventRemove: (isHeld: boolean, onHeld: typeof phone.onHeld) => {
      Object.assign(phone, { isHeld, onHeld });
      return () => {
        phone.isHeld = false;
      };
    },
  };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
// Marks what session replay can't see.
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => createElement('div', { 'data-masked': true }, children),
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage');
  },
}));
vi.mock('expo-clipboard', () => ({ setStringAsync: phone.clipboard }));
vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: async () => ({ status: 'granted' }),
  requestForegroundPermissionsAsync: phone.askForLocation,
  getCurrentPositionAsync: phone.position,
}));
vi.mock('../../../../modules/wifi-join/src/guest', () => ({
  joinGuest: async (network: unknown) => ({ result: await phone.join(network), accessPoint: null }),
  canJoinGuest: () => true,
  canReadCurrentNetwork: () => false,
  currentNetworkAmong: async () => null,
}));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => phone.viewerId }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => phone.isOffline }));
vi.mock('../../../hooks/use-header-actions', () => ({
  useHeaderActions: (bar: typeof phone.bar) => {
    phone.bar = bar;
  },
}));
vi.mock('../../../hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: ({ status }: { status: string }) => ({ isBlocked: status === 'error', reason: 'error' }),
}));
vi.mock('../../../lib/analytics', () => ({
  track: (name: string, properties: object) => phone.events.push({ name, ...properties }),
  setPersonProperties: vi.fn(),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.account,
  isAuthCredentialGenerationCurrent: (account: number) => account === phone.account,
}));
vi.mock('../../../lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => 1 }));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: (_error: Error, context: unknown) => phone.reported.push(context),
}));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: async () => true }));
vi.mock('../../../lib/ble/last-connected-board-store', () => ({ getStoredLastConnectedBoard: async () => null }));
vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: string, variables: unknown) => {
      const operation = /(?:query|mutation) (\w+)/.exec(document)?.[1] as keyof typeof server;
      return server[operation](variables);
    },
  }),
}));
vi.mock('../../../providers/feature-flag-context', () => ({ useFeatureFlag: () => undefined }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: phone.viewerId !== null, isLoading: false }),
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async (dialog: Dialog) => {
    phone.dialogs.push(dialog);
    return phone.isSure;
  },
}));
vi.mock('../../../providers/toast-provider', () => {
  const toaster = { showToast: (words: string) => phone.toasts.push(words) };
  return { useToast: () => toaster };
});
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: {},
    brandColors: { primaryFill: '#7c5cff', primaryStrong: '#b9a8ff' },
    surfaces: { grouped: {} },
  }),
}));
vi.mock('../../gym-arrival/use-home-arrival', () => ({ useHomeArrival: () => (phone.isCardUp ? {} : null) }));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('i', { role: 'progressbar' }),
}));
vi.mock('../../AppMenu', async () => (await import('../../video-post/__tests__/fake-native')).controls.AppMenu);
vi.mock('../../Button', () => ({
  Button: ({
    title,
    accessibilityLabel,
    onPress,
    disabled = false,
    loading = false,
  }: {
    title: string;
    accessibilityLabel?: string;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
  }) =>
    createElement(
      'button',
      { 'aria-label': accessibilityLabel, onClick: onPress, disabled: disabled || loading, 'aria-busy': loading },
      title,
    ),
}));
vi.mock('../../Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('article', null, children),
}));
vi.mock(
  '../../ChromeIconButton',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ChromeIconButton,
);
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title, body }: { title: string; body: string }) => createElement('p', null, `${title}. ${body}`),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../InlineSheetError', () => ({
  InlineSheetError: ({ message, visible }: { message: string | null; visible: boolean }) =>
    visible ? createElement('p', { role: 'alert' }, message) : null,
}));
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../OfflineState', () => ({
  OfflineState: ({ reason, onRetry }: { reason: string; onRetry: () => void }) =>
    createElement('button', { onClick: onRetry }, `placard: ${reason}`),
}));
vi.mock('../../ShelfDismissButton', () => ({
  ShelfDismissButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) =>
    createElement('button', { 'aria-label': accessibilityLabel, onClick: onPress }),
}));
vi.mock('../../ShelfHeader', () => ({
  ShelfSection: ({ title, trailing, children }: { title: string; trailing?: ReactNode; children?: ReactNode }) =>
    createElement('section', null, createElement('h2', null, title), trailing, children),
}));
vi.mock('../../SwitchRow', () => ({
  SwitchRow: (row: {
    label: string;
    description?: string;
    value: boolean;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
  }) =>
    createElement(
      'button',
      {
        role: 'switch',
        'aria-label': row.label,
        'aria-checked': row.value,
        disabled: row.disabled,
        onClick: () => row.onValueChange(!row.value),
      },
      row.description,
    ),
}));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../TextAction', async () => (await import('../../video-post/__tests__/fake-native')).controls.TextAction);
vi.mock('../../comp-setup/CompFormParts', () => {
  const Plain = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return {
    CompFormScroll: ({ children }: { children?: ReactNode }) => createElement('main', null, children),
    CompFootnote: Plain,
    CompGroupLabel: Plain,
    CompGroup: ({ children, footnote }: { children?: ReactNode; footnote?: string }) =>
      createElement('div', null, children, footnote),
    CompTextField: (field: {
      label: string;
      value: string;
      editable: boolean;
      error: string | null;
      secureTextEntry?: boolean;
      accessory?: ReactNode;
      onChangeText: (text: string) => void;
      onBlur?: () => void;
      onFocus?: () => void;
    }) =>
      createElement(
        'div',
        null,
        createElement('input', {
          type: 'text',
          role: 'textbox',
          'aria-label': field.label,
          value: field.value,
          disabled: !field.editable,
          'data-hidden': field.secureTextEntry,
          onBlur: field.onBlur,
          onFocus: field.onFocus,
          onChange: ({ target }: { target: { value: string } }) => field.onChangeText(target.value),
        }),
        field.accessory,
        field.error ? createElement('em', null, field.error) : null,
      ),
  };
});

import { resetRecentBoardScansForTests } from '../../../lib/ble/recent-board-scan';
import {
  beginArrivalOpening,
  openArrivalsFor,
  publishArrival,
  resetArrivalStoreForTests,
} from '../../../lib/gym-arrival/arrival-store';
import { resetAnsweredWifiRowsForTests } from '../../../lib/guest-wifi/answered-wifi-rows';
import type { GymGuestWifi } from '../../../lib/guest-wifi/guest-wifi-requests';
import { native, resetNative } from '../../video-post/__tests__/fake-native';

export const PASSWORD = 'climb-hard-2027';
export const NAME = 'Cellar_Guest';
export const NETWORK: GymGuestWifi = {
  gymUuid: 'cellar',
  ssid: NAME,
  passwordAccess: 'SHARED',
  updatedAt: '2027-01-01T09:00:00.000Z',
  viewerCanRemove: false,
};

/** The gym shares this network, or none. Staff can change it. */
export function shares(network: GymGuestWifi | null, canShare = false) {
  server.GymGuestWifi.mockResolvedValue({ gymGuestWifi: network });
  server.GymPageGuestWifi.mockResolvedValue({
    gymGuestWifi: network,
    gym: { uuid: 'cellar', viewerCanShareGuestWifi: canShare },
  });
}
export const reveals = (password: string | null = PASSWORD, ssid = NAME) =>
  server.RevealGymGuestWifiPassword.mockResolvedValue({
    revealGymGuestWifiPassword: password === null ? null : { ssid, password },
  });

/** The app found them at this gym, as it does on opening. */
export function arriveAt(gymUuid: string) {
  const place = { gymUuid, gymName: 'Rock Cellar', boardUuid: 'b1', latitude: null, longitude: null };
  const found: ArrivalDecision = { outcome: 'none', reason: 'active_board_heard', place };
  publishArrival(found, { userId: 'me', detectedAt: Date.now(), settled: true });
}

export let client = new QueryClient();
export const onScreen = (children: ReactNode) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
export const draw = (children: ReactNode) => render(onScreen(children));

/** Every place the name and the password could slip out of what replay masks, as one string. */
export const everythingSaid = () =>
  JSON.stringify([phone.events, phone.reported, phone.toasts, phone.dialogs, phone.went, native.said]);

beforeEach(() => {
  vi.resetAllMocks();
  resetNative();
  Object.assign(phone, {
    viewerId: 'me',
    isOffline: false,
    isCardUp: false,
    isSure: true,
    isFocused: true,
    account: 1,
    dialogs: [],
    toasts: [],
    events: [],
    reported: [],
    went: [],
    bar: {},
    isHeld: false,
  });
  phone.join.mockResolvedValue({ outcome: 'joined', confirmed: true });
  phone.clipboard.mockResolvedValue(true);
  phone.position.mockImplementation(async () => ({
    coords: { latitude: 51.5, longitude: -0.1, accuracy: 20 },
    timestamp: Date.now(),
  }));
  shares(NETWORK);
  reveals();
  server.SaveGymGuestWifi.mockResolvedValue({ saveGymGuestWifi: { uuid: 'cellar' } });
  server.RemoveGymGuestWifi.mockResolvedValue({ removeGymGuestWifi: true });
  resetRecentBoardScansForTests();
  resetAnsweredWifiRowsForTests(null);
  resetArrivalStoreForTests(null);
  openArrivalsFor('me');
  beginArrivalOpening();
  client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
});
afterEach(cleanup);
